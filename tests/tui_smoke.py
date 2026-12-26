import fcntl
import os
import pty
import re
import select
import struct
import subprocess
import sys
import tempfile
import termios
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "Server" / "stack" / "mse_setup.py"
ANSI = re.compile(rb"\x1b\[[0-9;?]*[A-Za-z]")
ESC = b"\x1b"
ENTER = b"\r"


def child(args):
    sys.path.insert(0,str(SCRIPT.parent))
    import mse_setup as panel
    root = Path(os.environ["MSE_TEST_ROOT"])
    def record(name):
        with (root/"effects").open("a") as out:
            out.write(name+"\n")
    def guard(event,args):
        if event in ("socket.connect","socket.bind","subprocess.Popen","os.system"):
            raise AssertionError("Unexpected external operation: " + event)
        if event in ("shutil.rmtree","os.remove","os.rmdir","os.rename","os.mkdir","os.chmod"):
            if isinstance(args[0],(str,bytes,Path)) and os.path.isabs(args[0]) and not Path(args[0]).resolve().is_relative_to(root):
                raise AssertionError("Unexpected file operation outside fixture")
    sys.addaudithook(guard)
    def cmd(argv,**kwargs):
        if argv[0]=="systemctl" and argv[1] in ("is-active","try-restart","start","stop","restart"):
            record(" ".join(argv))
            return subprocess.CompletedProcess(argv,0,"active\n","")
        if argv[0]=="journalctl":
            record("journal fixture")
            return subprocess.CompletedProcess(argv,0,"Synthetic service entry\n","")
        raise AssertionError("Unexpected fixture command")
    panel.subprocess.run=cmd
    panel.socket.gethostname=lambda:"mse-fixture"
    panel.Stack.version=lambda self:"fixture"
    panel.Stack.probe_all=lambda self:[(key,"up","fixture") for key in ("router","backend","tunnel","bot")]
    panel.Stack.admin_models=lambda self:{"model":"preview","models":["preview","sample"]}
    def execute(setup):
        record("installer "+setup.action)
        return 0
    panel.Setup.run_checks=lambda self:True
    panel.Setup.run_installer=execute
    panel.Setup.do_uninstall=lambda self,wipe: (_ for _ in ()).throw(AssertionError("Removal outside smoke scope"))
    raise SystemExit(panel.main(args))


class Terminal:
    def __init__(self, base, cols=80, rows=28, plain=False):
        self.base=base
        self.env={"HOME":str(base),"PATH":str(base/"bin"),"USER":"fixture","TERM":"xterm-256color",
                  "LANG":"C.UTF-8","PYTHONIOENCODING":"utf-8","PYTHONDONTWRITEBYTECODE":"1","MSE_TEST_ROOT":str(base),
                  "MSE_ENV_FILE":str(base/"mse.env"),"MSE_PREFIX":str(base/"prefix"),"MSE_STATE_DIR":str(base/"state"),
                  "MSE_UNIT_DIR":str(base/"units"),"MSE_BIN_DIR":str(base/"bin")}
        self.env["NO_COLOR" if plain else "MSE_FORCE_COLOR"]="1"
        self.fd,slave=pty.openpty()
        fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack("HHHH",rows,cols,0,0))
        self.proc=subprocess.Popen([sys.executable,str(Path(__file__).resolve()),"child"],stdin=slave,stdout=slave,stderr=slave,env=self.env,start_new_session=True)
        os.close(slave)
        self.raw=b""
        self.cursor=0

    def send(self, keys):
        os.write(self.fd,keys)

    def read(self,timeout=.05):
        readable,_,_=select.select([self.fd],[],[],timeout)
        if readable:
            try: self.raw+=os.read(self.fd,65536)
            except OSError: pass

    def expect(self,text,seconds=4):
        until=time.monotonic()+seconds
        while time.monotonic()<until:
            self.read()
            if text.encode() in ANSI.sub(b"",self.raw[self.cursor:]):
                until_quiet=time.monotonic()+.045
                while time.monotonic()<until_quiet:
                    self.read(.01)
                self.cursor=len(self.raw)
                return
            if self.proc.poll() is not None:break
        raise AssertionError("PTY did not reach: "+text)

    def close(self):
        try:
            if self.proc.poll() is None:
                self.proc.terminate()
                self.proc.wait(timeout=2)
        finally:
            os.close(self.fd)

    def snapshot(self,name,screen):
        target=os.getenv("MSE_TUI_EVIDENCE")
        if not target:return
        folder=Path(target);folder.mkdir(parents=True,exist_ok=True)
        lines=ANSI.sub(b"",self.raw).decode("utf-8","replace").replace("\r","").splitlines()
        starts=[i for i,line in enumerate(lines) if "╭" in line and screen in line]
        if not starts:raise AssertionError("Missing visual frame "+screen)
        start=starts[-1];end=next((i+1 for i in range(start,len(lines)) if "╰" in lines[i]),len(lines))
        (folder/(name+".txt")).write_text("\n".join(lines[start:end])+"\n")

    def selection(self,n,next_label):
        self.send(str(n).encode()+ENTER);self.expect(next_label)

    def leave(self):
        self.send(b"q")
        self.proc.wait(timeout=2)
        assert self.proc.returncode==0


def main():
    with tempfile.TemporaryDirectory(prefix="mse-tui-pty-") as work:
        root=Path(work);cfg=root/"mse.env";(root/"prefix").mkdir()
        cfg.write_text("MSE_OWNER_ID=111\nMSE_API_ID=22222\nMSE_API_HASH="+"a"*32+"\nMSE_BOT_TOKEN=123456:"+"b"*32+"\nMSE_TAILSCALE_KEY=tskey-"+"auth-synthetic0000\n")
        original=cfg.read_bytes()
        t=Terminal(root,80,28)
        try:
            t.expect("6. Diagnostics")
            t.snapshot("01-main","Control Center")
            t.selection(1,"Full setup · credentials");t.snapshot("02-full-setup","Full setup · credentials")
            t.send(ENTER);t.expect("Full setup · gateway");t.snapshot("03-full-gateway","Full setup · gateway")
            t.send(ENTER);t.expect("Confirm full setup");t.snapshot("04-full-review","Confirm full setup")
            t.send(ENTER);t.expect("1. Full setup")
            assert cfg.read_bytes()==original and not (root/"effects").exists()
            t.selection(2,"Replace the token");t.snapshot("05-bot-token","Bot token")
            t.send(b" "+b"invalid-fixture-canary"+ENTER);t.expect("must look like")
            assert b"invalid-fixture-canary" not in t.raw
            t.send(ESC);t.expect("1. Full setup")
            assert cfg.read_bytes()==original
            t.selection(3,"Positive numeric Telegram user ID");t.snapshot("06-owner-id","Owner ID")
            t.send(b" "+b"\x15"+b"333"+ENTER);t.expect("333")
            t.send(ENTER);t.expect("return to the menu");t.send(ENTER);t.expect("1. Full setup")
            assert cfg.read_bytes()==original.replace(b"MSE_OWNER_ID=111",b"MSE_OWNER_ID=333")
            t.selection(4,"6. Telegram API app");t.snapshot("07-connections","Connections & limits")
            t.selection(1,"Exact backend model name");t.send(ESC);t.expect("Connections & limits")
            t.send(ESC);t.expect("1. Full setup")
            t.selection(5,"Uninstall MSE");t.snapshot("08-operations","Services & maintenance")
            t.selection(1,"Service Control");t.send(ESC);t.expect("Services & maintenance")
            t.send(ESC);t.expect("1. Full setup")
            t.selection(6,"Router diagnostics");t.snapshot("09-diagnostics","Diagnostics")
            start=len(t.raw);t.selection(1,"return to the menu");t.send(ENTER);t.expect("Router diagnostics");assert b"stack health" in ANSI.sub(b"", t.raw[start:])
            t.send(ESC);t.expect("1. Full setup");t.leave()
            assert b"Traceback" not in t.raw
            assert b"123456:"+b"b"*32 not in t.raw and b"a"*32 not in t.raw
            print("PASS: real PTY navigation, full setup cancellation, isolated owner save, invalid secret redaction, back paths")
        finally:t.close()
        for cols in (32,40,58):
            t=Terminal(root,cols,24)
            try:
                t.expect("6. Diagnostics");t.snapshot(f"main-{cols}","Control");t.leave()
            finally:t.close()
        plain=Terminal(root,60,24,True)
        try:
            plain.expect("Number, Enter for default")
            plain.send(b"bad\n");plain.expect("Choose a listed number")
            plain.send(b"q\n");plain.proc.wait(timeout=2);assert plain.proc.returncode==0
        finally:plain.close()
        cli=subprocess.run([sys.executable,str(Path(__file__).resolve()),"child"],stdin=subprocess.DEVNULL,env=t.env,capture_output=True,timeout=4)
        assert cli.returncode==0 and b"stack health" in cli.stdout
        bad=subprocess.run([sys.executable,str(SCRIPT),"--once"],stdin=subprocess.DEVNULL,env=t.env,capture_output=True,timeout=4)
        assert bad.returncode==2 and b"without arguments" in bad.stdout
        print("PASS: 32/40/58-column menus, NO_COLOR fallback, noninteractive health and actual unsupported-flag entry point")
    return 0


if __name__=="__main__":
    if len(sys.argv)>1 and sys.argv[1]=="child":
        child(sys.argv[2:])
    raise SystemExit(main())
