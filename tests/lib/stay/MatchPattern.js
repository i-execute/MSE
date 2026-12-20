







































(function() {

const validProtocols = ['http:', 'https:', 'ftp:', 'file:'];
const REG_HOST = /^(?:\*\.)?[^*\/]+$|^\*$|^$/;
const REG_PARTS = new RegExp('^([a-z*]+:|\\*:)//([^/]+)?(/.*)$');



function MatchPattern(pattern) {
  this._pattern = pattern;
 
  
  if (pattern == "<all_urls>") {
    this._all = true;
    this._protocol = "all_urls";
    return;
  } else {
    this._all = false;
  }

  let m = pattern.match(REG_PARTS);
  if (!m) {
    throw new Error("@match: Could not parse the pattern: " + pattern);
  }
   
  const protocol = m[1];
  this._protocol = protocol;
  let host = m[2];
  const path = m[3];

  if (protocol != "*:" && validProtocols.indexOf(protocol) == -1) {
    throw new Error(`@match: Invalid protocol (${protocol}) specified.`);
  }

  if (!host && protocol != "file:") {
    throw new Error(`@match: No host specified for (${protocol}).`)
  } else if (host && protocol == "file:") {
    throw new Error("@match: Invalid (file:) URI, missing prefix \"/\"?");
  }

  if (!REG_HOST.test(host)) {
    throw new Error("@match: Invalid host specified.");
  }

  if (path[0] !== "/") {
    throw new Error("@match: Invalid path specified.");
  }

  if (host) {
    
    
    
    this._hostExpr = new RegExp("^" +
        
        
        
        
        host.replace(/\./g, "\\.").replace(/^\*$/, ".*")
        
        
            .replace("*\\.", "(.*\\.)?") + "$", "i");
  } else {
    
    this._hostExpr = /^$/;
  }
  this._pathExpr = window.GM_convert2RegExp(path, false, true);
}


MatchPattern.prototype.__defineGetter__('pattern',
function MatchPattern_getPattern() { return '' + this._pattern; });


MatchPattern.prototype.doMatch = function(url) {
  if (validProtocols.indexOf(url.protocol) == -1) return false;
  if (this._all) return true;
  if (this._protocol != '*:' && this._protocol != url.protocol) return false;

  const path = url.pathname + url.search;
  return this._hostExpr.test(url.hostname) && this._pathExpr.test(path);
};


window.MatchPattern = MatchPattern;
})();
