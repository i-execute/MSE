'use strict';

function presentationBlock(source, token) {
  const pos = source.indexOf(token);
  const marker = ';(function(){\nvar __ssW=window,__msePageWindow=window;\n';
  const end = '\n})();\n\n})();';
  const left = source.lastIndexOf(marker, pos);
  const right = source.indexOf(end, pos);
  if (pos < 0 || left < 0 || right <= pos) throw new Error('Missing presentation module ' + token);
  return source.slice(left, right + end.length);
}

function instrumentShell(source) {
  const start = "    win.__mse = {";
  const parserStart = source.indexOf('function handle(block) {', source.indexOf('agent: function (payload, onStage)'));
  const parserEnd = source.indexOf('          function read()', parserStart);
  if (parserStart < 0 || parserEnd < parserStart) throw new Error('Missing stream presentation decoder');
  const wireDecoder = source.slice(parserStart, parserEnd).trim();
  const test = `
    var simulatedOwners = [];
    var showFixtureStrip = true;
    function fixtureStrip() {
      if (!pop || !showFixtureStrip) return;
      var before = body.querySelector('[data-mse="agent-status"]');
      if (before && state.route === 'answers' && agentIsWorking(state.agent) && before.querySelector('.agent-stage-label')?.textContent === agentActivityLabel(state.agent)) { syncCoreActivity(); return; }
      if (before) before.remove();
      var hint = body.querySelector('.reconnect-hint');
      if (hint) hint.remove();
      renderAgentProgress(state.agent);
      syncCoreActivity();
      layout();
    }
    win.__coreVisualFixture = {
      statusOnly: function (enabled) { showFixtureStrip = !enabled; if (pop) render(); },
      wire: function (id, block) {
        var result = null, hasReceivedStage = false;
        var onStage = function (name, source) { showAgentStage(simulatedOwners[id], name, source); };
        ${wireDecoder}
        handle(block);
        fixtureStrip();
        return hasReceivedStage;
      },
      start: function () {
        state.loading = false;
        state.route = 'status';
        state.agent = { state:'running', stage:'Sending request', corePhase:'Sending request' };
        var id = simulatedOwners.push(state.agent) - 1;
        render(); fixtureStrip();
        return id;
      },
      stage: function (id, name, source) { showAgentStage(simulatedOwners[id], name, source); fixtureStrip(); },
      end: function (id, value) {
        simulatedOwners[id].coreEnded = true;
        if (simulatedOwners[id] === state.agent) state.agent = { state:value, text:value };
        render(); fixtureStrip();
      },
      loading: function (enabled) {
        state.agent = null; state.route='answers'; state.loading = enabled; render();
      },
      reconnect: function (seconds, scheduled) {
        state.loading = false; state.route = 'status';
        state.agent = { state:'reconnecting', countdown:seconds, coreRetryScheduled:scheduled };
        render(); fixtureStrip();
      },
      questions: function (items, active, loading, error) {
        var records = items.map(function (item) {
          var options = item.options || [], type = item.type || (options.length ? 'multichoice' : 'shortanswer');
          var node = item.nodeId ? doc.getElementById(item.nodeId) : null;
          var images = (item.imageIds || []).map(function (id) { var img=doc.getElementById(id); return img ? img.currentSrc || img.src : ''; }).filter(Boolean);
          var controls = (item.controls || []).map(function (control) { return { kind:control.kind, label:control.label || '', node:doc.getElementById(control.id) }; }).filter(function(control){return control.node;});
          return { node:node, text:item.text, controls:controls, images:images, supported:!!TYPE_INFO[type], unsupported:UNSUPPORTED[type], type:type,
            answers:options.map(function (option) { if(typeof option==='string')return {text:option};var img=doc.getElementById(option.imageId||'');return {text:option.text, kind:'choice', imgSrc:img ? img.currentSrc||img.src : '',input:option.inputId?doc.getElementById(option.inputId):null}; }) };
        });
        state.viewQuestionTexts = records.map(function (q) { return q.text; });
        state.viewQuestionIndex = active;
        state.question = records[active] || null;
        state.loading = !!loading;
        state.error = error || null;
        state.rows = Array.isArray(items[active]?.rows) ? items[active].rows : [];
        if(items[active]?.displayResult) state.agent={state:'ok',coreEnded:true,fixtureResult:true};
        else if(state.agent?.fixtureResult) state.agent=null;
        state.tier = 'base';
        state.route = 'answers';
        render();
      },
      modelInfo: function (check, probe) { state.gw.check = check; state.gw.probe = probe; render(); },
      modelReply: function (reply, url) { rememberResponseModel(reply, url); render(); },
      repaint: function () { render(); fixtureStrip(); }
    };
`;
  const block = presentationBlock(source, 'var shellCoreArt =');
  if (block.split(start).length !== 2) throw new Error('Missing fixture insertion point');
  return block.replace(start, test + start);
}

function instrumentDebug(source) {
  const start = '    win.__ssDebugOpen = open;';
  const test = `
    win.__coreVisualDebug = {
      show: function () {
        host.style.display = 'block';
        if (!host.isConnected) doc.documentElement.appendChild(host);
        announceDebug(true); tab = 'key'; panel.innerHTML = ''; renderHead();
      },
      wait: observeDebugCheck, reset: resetDebugWork, hide: hide,
      mark: function () { return panel.querySelector('.mse-debug-core'); }
    };
`;
  const block = presentationBlock(source, 'var debugCoreArt =');
  if (block.split(start).length !== 2) throw new Error('Missing fixture insertion point');
  return block.replace(start, test + start);
}

module.exports = { presentationBlock, instrumentShell, instrumentDebug };
