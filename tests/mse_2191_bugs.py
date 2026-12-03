#!/usr/bin/env python3
"""tests/mse_2191_bugs.py - Acceptance & Verification Test Suite for MSE 2.19.1 (4 Field Bugs).

Validates:
1. BUG 1: Honest stages client (zero fabricated 'reasoning…', no 450ms stageTimer, no reader fallback,
   honest stage mapping, 'receiving response' defaults in mse-ui.js and mse-bridge.js).
2. BUG 2: Honest stages router (starts at 'receiving response' or 'looking at image', never emits 'reasoning'
   unless upstream actually emits reasoning deltas, transitions to 'writing answer' on content delta/completion).
3. BUG 3: Inline SVG back arrow (replaces bare Unicode '←' in head() with inline SVG chevron 14x14).
4. BUG 4: Bot announce MTProto BOT_METHOD_INVALID fix & tunnel:show BUTTON_URL_INVALID URL fallback.
5. Packaging & Verification: repacked userscript artifact mse.user.js clean of all forbidden patterns,
   version 2.19.1 verified everywhere.
"""
import asyncio
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Server"))

from bot import main as bot_main
from bot import screens, ui


def test_versions():
    print("[1/6] Verifying version 2.19.1 consistency across project...")
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    assert pkg.get("version") == "2.19.1", f"package.json version {pkg.get('version')} != 2.19.1"

    pkg_lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
    assert pkg_lock.get("version") == "2.19.1", f"package-lock.json version {pkg_lock.get('version')} != 2.19.1"

    router = (ROOT / "Server" / "mse-router.js").read_text(encoding="utf-8")
    assert "const VERSION = '2.19.1';" in router, "Server/mse-router.js VERSION != 2.19.1"

    bridge = (ROOT / "Extensions" / "src" / "mse-bridge.js").read_text(encoding="utf-8")
    assert "MSE 2.19.1 · online" in bridge, "Extensions/src/mse-bridge.js != 2.19.1"

    artifact = (ROOT / "Storage" / "artifacts" / "mse.user.js").read_text(encoding="utf-8")
    assert re.search(r"@version\s+2\.19\.1", artifact), "Storage/artifacts/mse.user.js @version != 2.19.1"
    print("  -> Passed: Version 2.19.1 verified everywhere.")


def test_bug1_honest_stages_client():
    print("[2/6] Verifying BUG 1: Honest stages in client (mse-bridge.js and mse-ui.js)...")
    bridge = (ROOT / "Extensions" / "src" / "mse-bridge.js").read_text(encoding="utf-8")
    assert "stageTimer" not in bridge, "stageTimer must be completely removed from mse-bridge.js"
    assert "setTimeout" not in bridge or "450" not in bridge, "450ms timer must not exist in mse-bridge.js"
    assert "hasReceivedStage = true;\n                onStage('reasoning…');" not in bridge, "Fabricated reader fallback must be removed"

    ui_js = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")
    assert "var stg = ai.stage || 'receiving response';" in ui_js, "ai.stage must default to 'receiving response'"
    assert "txt = (st.stage ? (st.stage.replace(/…+$/, '') + '…') : 'receiving response…');" in ui_js, "agentStrip must default to receiving response"
    assert "s.indexOf('receiving') >= 0 || s.indexOf('response') >= 0" in ui_js, "actionIcon must handle receiving response"

    artifact = (ROOT / "Storage" / "artifacts" / "mse.user.js").read_text(encoding="utf-8")
    assert "onStage('reasoning…')" not in artifact, "Built userscript must not have onStage('reasoning…')"
    assert "stageTimer" not in artifact, "Built userscript must not have stageTimer"
    assert "receiving response" in artifact, "Built userscript must contain 'receiving response'"
    print("  -> Passed: BUG 1 verified. Zero fabricated reasoning stages in client.")


def test_bug2_honest_stages_router():
    print("[3/6] Verifying BUG 2: Honest stages in router (Server/mse-router.js)...")
    router_js = (ROOT / "Server" / "mse-router.js").read_text(encoding="utf-8")
    assert "const initialStage = body.image && body.image.length ? 'looking at image' : 'receiving response';" in router_js, \
        "Router must default non-image initial stage to 'receiving response'"
    assert "if (streaming) event('stage', { stage: body.image && body.image.length ? 'looking at image' : 'reasoning' });" not in router_js, \
        "Router must not emit fabricated 'reasoning' stage at connection"

    # Test router SSE live sequences using Node.js script
    test_node_script = """
    const http = require('http');
    const fs = require('fs');
    const path = require('path');
    const os = require('os');

    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mse-test-router-'));
    process.env.MSE_DATA_DIR = data;
    process.env.MSE_ADMIN_TOKEN = 'adm_test_token';
    process.env.MSE_PORT = '0';
    process.env.MSE_MODEL = 'test-model';

    const router = require('./Server/mse-router');
    const KEY = 'mse_' + '9'.repeat(48);

    async function run() {
      let upstreamMode = 'no_reasoning';
      const upstream = http.createServer((req, res) => {
        if (req.url === '/v1/models') {
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end('{"data":[{"id":"test-model"}]}');
        }
        let raw = '';
        req.on('data', c => { raw += c; });
        req.on('end', () => {
          if (upstreamMode === 'no_reasoning') {
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            setTimeout(() => {
              res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '{"answer": "Paris"}' } }] }) + '\\n\\n');
              res.end('data: [DONE]\\n\\n');
            }, 30);
          } else if (upstreamMode === 'with_reasoning') {
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            res.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: 'France capital' } }] }) + '\\n\\n');
            setTimeout(() => {
              res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '{"answer": "Paris"}' } }] }) + '\\n\\n');
              res.end('data: [DONE]\\n\\n');
            }, 30);
          }
        });
      });

      await new Promise(r => upstream.listen(0, '127.0.0.1', r));
      router.CFG.upstreamUrl = 'http://127.0.0.1:' + upstream.address().port;
      await new Promise(r => router.server.listen(0, '127.0.0.1', r));
      const base = 'http://127.0.0.1:' + router.server.address().port;

      await fetch(base + '/mse/v1/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: KEY, moodleId: '8888' })
      });
      await fetch(base + '/admin/allow', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-token': 'adm_test_token' },
        body: JSON.stringify({ moodleId: '8888' })
      });

      // Case A: No reasoning stream
      upstreamMode = 'no_reasoning';
      const resA = await fetch(base + '/mse/v1/agent', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer ' + KEY },
        body: JSON.stringify({ question: 'Capital of France?', options: ['Paris', 'Rome'] })
      });
      const textA = await resA.text();
      const stagesA = [...textA.matchAll(/event: stage\\ndata: (\\{[^}]+\\})/g)].map(m => JSON.parse(m[1]).stage);
      if (stagesA.includes('reasoning')) {
        throw new Error('Case A emitted reasoning when model did not reason: ' + JSON.stringify(stagesA));
      }
      if (stagesA[0] !== 'receiving response') {
        throw new Error('Case A initial stage was not receiving response: ' + JSON.stringify(stagesA));
      }
      if (!stagesA.includes('writing answer')) {
        throw new Error('Case A did not emit writing answer: ' + JSON.stringify(stagesA));
      }

      // Case B: Stream with reasoning
      upstreamMode = 'with_reasoning';
      const resB = await fetch(base + '/mse/v1/agent', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer ' + KEY },
        body: JSON.stringify({ question: 'Complex math problem?', options: ['Paris', 'Rome'] })
      });
      const textB = await resB.text();
      const stagesB = [...textB.matchAll(/event: stage\\ndata: (\\{[^}]+\\})/g)].map(m => JSON.parse(m[1]).stage);
      if (stagesB[0] !== 'receiving response' || stagesB[1] !== 'reasoning' || stagesB[2] !== 'writing answer') {
        throw new Error('Case B stage sequence incorrect: ' + JSON.stringify(stagesB));
      }

      // Case C: Image query
      upstreamMode = 'no_reasoning';
      const resC = await fetch(base + '/mse/v1/agent', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer ' + KEY },
        body: JSON.stringify({ question: 'Identify diagram', options: ['Paris', 'Rome'], image: [{ data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' }] })
      });
      const textC = await resC.text();
      const stagesC = [...textC.matchAll(/event: stage\\ndata: (\\{[^}]+\\})/g)].map(m => JSON.parse(m[1]).stage);
      if (stagesC[0] !== 'looking at image') {
        throw new Error('Case C initial stage was not looking at image: ' + JSON.stringify(stagesC));
      }

      router.server.close();
      upstream.close();
      console.log('SSE router stages OK');
    }

    run().catch(e => { console.error(e); process.exit(1); });
    """
    proc = subprocess.run(["node", "-e", test_node_script], cwd=str(ROOT), capture_output=True, text=True, timeout=30)
    assert proc.returncode == 0, f"Router SSE test failed: {proc.stderr}\n{proc.stdout}"
    assert "SSE router stages OK" in proc.stdout
    print("  -> Passed: BUG 2 verified. Router SSE emits honest stages in exact order.")


def test_bug3_svg_back_arrow():
    print("[4/6] Verifying BUG 3: Inline SVG back arrow in mse-ui.js and built artifact...")
    ui_js = (ROOT / "Extensions" / "src" / "mse-ui.js").read_text(encoding="utf-8")
    assert "press(el('button', 'ib back-btn', '←')" not in ui_js, "Bare Unicode '←' must be removed from head() in mse-ui.js"
    assert '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"></path></svg>' in ui_js, \
        "Inline SVG chevron must be present in head() back button"

    artifact = (ROOT / "Storage" / "artifacts" / "mse.user.js").read_text(encoding="utf-8")
    assert "'←'" not in artifact, "Built userscript must not have '←'"
    assert "back-btn" in artifact and "M15 18l-6-6 6-6" in artifact, "Built userscript must contain SVG chevron in back-btn"
    print("  -> Passed: BUG 3 verified. Back button renders inline SVG chevron.")


def test_bug4_bot_announce_and_tunnel_url():
    print("[5/6] Verifying BUG 4: Bot announce BOT_METHOD_INVALID fix and tunnel URL button fallback...")
    # Part 1: tunnel_screen BUTTON_URL_INVALID
    scr_empty = screens.tunnel_screen({"url": ""})
    html_empty = scr_empty.to_html()
    assert '<tg-button type="url"' not in html_empty, f"Unexpected URL button for empty URL: {html_empty}"
    assert "Public URL is offline or not provisioned" in html_empty

    scr_none = screens.tunnel_screen({"url": None})
    assert '<tg-button type="url"' not in scr_none.to_html()

    scr_off = screens.tunnel_screen({"url": "off"})
    assert '<tg-button type="url"' not in scr_off.to_html()

    scr_valid = screens.tunnel_screen({"url": "https://gateway.example.com"})
    assert '<tg-button type="url" url="https://gateway.example.com/health">' in scr_valid.to_html()

    # Part 2: Bot API fallback on MTProto [400] BOT_METHOD_INVALID
    class MTProtoFailingApp:
        def __init__(self):
            self.bot_api_calls = []

        async def send_rich(self, chat_id, rich, via="mt"):
            raise RuntimeError("goygram.errors.rpc.RPCError: [400] BOT_METHOD_INVALID")

        async def bot_req(self, endpoint, **kwargs):
            self.bot_api_calls.append((endpoint, kwargs))
            return {"message_id": 999}

    async def run_announce_test():
        bot = bot_main.Bot()
        app = MTProtoFailingApp()
        bot.app = app
        bot_main.OWNER_ID = 7610246474
        bot_main.BOT_TOKEN = ""

        item = {
            "moodleId": "77777",
            "name": "Алексей Смирнов",
            "deviceId": "dev-0123456789abcdef",
            "site": "study.kurskmed.com"
        }
        await bot.announce(item)
        assert len(app.bot_api_calls) == 1, f"Expected 1 bot API fallback call, got: {app.bot_api_calls}"
        endpoint, payload = app.bot_api_calls[0]
        assert endpoint == "sendMessage"
        assert payload["chat_id"] == 7610246474
        assert "Алексей Смирнов" in payload["text"]
        assert payload["reply_markup"] is not None
        assert "inline_keyboard" in payload["reply_markup"]
        assert payload["reply_markup"]["inline_keyboard"][0][0]["text"] == "Принять / Approve"

    asyncio.run(run_announce_test())
    print("  -> Passed: BUG 4 verified. Bot handles BOT_METHOD_INVALID and BUTTON_URL_INVALID gracefully.")


def test_audit():
    print("[6/6] Verifying repository audit with zero fingerprints...")
    proc = subprocess.run([sys.executable, "scripts/audit.py", "--strict"], cwd=str(ROOT), capture_output=True, text=True, timeout=60)
    assert proc.returncode == 0, f"Audit failed: {proc.stderr}\n{proc.stdout}"
    assert "0 hits" in proc.stdout
    print("  -> Passed: Audit clean across all files (0 hits).")


if __name__ == "__main__":
    print("=================================================================")
    print("  MSE 2.19.1 Field Bugs Acceptance & Verification Suite")
    print("=================================================================")
    test_versions()
    test_bug1_honest_stages_client()
    test_bug2_honest_stages_router()
    test_bug3_svg_back_arrow()
    test_bug4_bot_announce_and_tunnel_url()
    test_audit()
    print("=================================================================")
    print("  ALL 6/6 MSE 2.19.1 ACCEPTANCE VERIFICATIONS PASSED!")
    print("=================================================================")
