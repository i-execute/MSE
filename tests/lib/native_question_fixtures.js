'use strict';

const target = 'https://shell.example.com/course/controls-preview';
const art = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#ddd"/><circle cx="55" cy="45" r="20" fill="#777"/><rect x="95" y="24" width="38" height="42" rx="5" fill="#555"/></svg>');
const neutralPage = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f2f1ef;color:#242424;font:16px system-ui}main{max-width:740px;margin:0 auto;padding:24px}header{font-weight:600;letter-spacing:.07em;margin-bottom:32px}h1{font-size:25px}p{line-height:1.55}.formulation{border:1px solid #ccc;padding:14px;background:#fff;border-radius:8px}.answer{display:grid;gap:12px}.answer label{display:block}.answer input,.answer select,.answer textarea{font:inherit;max-width:100%;box-sizing:border-box}.answer select,.answer input:not([type=checkbox],[type=radio]),.answer textarea{min-height:32px;width:100%}.answer img,.qtext img{max-width:100%;height:auto}.native-item{padding:9px;border:1px solid #aaa;margin:6px;display:inline-block}li{margin:8px 0}table{width:100%;border-spacing:8px}td{max-width:100px}</style><main><header>WORKSPACE / CONTROLS</header><h1>Design preferences</h1><p>Local UI test fixture. No live quiz, service, or submission.</p><div id="fixture"></div></main>`;
const dropdown = (id, label, extras='') => `<label for="${id}">${label}</label><select id="${id}" name="qfixture:1_${id}" ${extras}><option value="">Choose…</option><option value="s">Simple</option><optgroup label="Layouts"><option value="d">Detailed</option><option value="x" disabled>Unavailable</option></optgroup></select>`;
const radios = (multiple=false, images=false) => `<div class="r0"><input type="${multiple?'checkbox':'radio'}" id="a0" name="${multiple?'q0':'q'}" value="s"><label for="a0">${images?`<img alt="Circle sample" src="${art}">`:''}Simple</label></div><div class="r1"><input type="${multiple?'checkbox':'radio'}" id="a1" name="${multiple?'q1':'q'}" value="d"><label for="a1">Detailed</label></div>`;
const textInput = (id='note', type='text', attr='') => `<label for="${id}">Preview value</label><input id="${id}" type="${type}" name="qfixture:1_${id}" ${attr}>`;
const match = `<table><tr><td class="text">Morning notes</td><td class="control">${dropdown('matchA','Format A')}</td></tr><tr><td class="text">Evening notes</td><td class="control">${dropdown('matchB','Format B')}</td></tr></table>`;
const nativeDrag = '<span class="draghome choice1 native-item" draggable="true">Sample A</span><span class="draghome choice2 native-item" draggable="true">Sample B</span><span class="place1 drop native-item" tabindex="0">Drop here</span><input id="hiddenPlace" type="hidden" class="placeinput place1" value="0">';
const description = 'Read the example design preferences below.';
const questionTypes = {
  calculated: { label:'Enter a sample measurement.', body:textInput('number','number','min="0" max="9" step="0.5"'), edit:'number' },
  calculatedmulti: {label:'Choose a sample visual layout.',body:radios(),edit:'radio'},
  calculatedsimple:{label:'Enter a sample measurement.',body:textInput('sample'),edit:'text'},
  ddwtos:{label:'Arrange the sample labels.',body:nativeDrag,edit:'native'},
  ddmarker:{label:'Place labels on the sample image.',body:`<img src="${art}" alt="Sample markers">${nativeDrag}`,edit:'native'},
  ddimageortext:{label:'Place labels on the sample image.',body:`<img src="${art}" alt="Sample image">${nativeDrag}`,edit:'native'},
  description:{label:description,body:'<p>Informational text only.</p>',edit:'description'},
  essay:{label:'Write an example design note.',body:'<label for="essay">Note</label><textarea id="essay" name="qfixture:1_essay" rows="3"></textarea>',edit:'textarea'},
  match:{label:'Match two preview note layouts.',body:match,edit:'matching'},
  multianswer:{label:'Combine two independent sample fields.',body:`${dropdown('clozeA','Format')}${textInput('clozeB')}`,edit:'mixed'},
  multichoice:{label:'Choose a sample visual layout.',body:radios(false,true),edit:'radio'},
  ordering:{label:'Arrange the sample labels.',body:'<ol class="sortablelist"><li draggable="true" tabindex="0">Sample A</li><li draggable="true" tabindex="0">Sample B</li></ol><input id="hiddenPlace" type="hidden" name="qfixture:1_order" value="A,B">',edit:'native'},
  shortanswer:{label:'Enter a sample note title.',body:textInput('note'),edit:'text'},
  numerical:{label:'Enter a sample measurement.',body:textInput('number','number','min="0" max="9" step="0.5"'),edit:'number'},
  randomsamatch:{label:'Match two preview note layouts.',body:match,edit:'matching'},
  gapselect:{label:'Choose a sample format.',body:dropdown('gap','Format'),edit:'select'},
  truefalse:{label:'Choose a sample visual layout.',body:radios(),edit:'radio'}
};
const special = {
  multiselect:{type:'gapselect',label:'Choose one or more sample formats.',body:`<label for="multi">Formats</label><select id="multi" name="qfixture:1_multi" multiple size="4"><option value="a" selected>Paper</option><option value="b">Digital</option><option value="c">Audio</option><option value="x" disabled>Unavailable</option></select>`,edit:'multi'},
  duplicateoptions:{type:'gapselect',label:'Two options share a visible caption.',body:'<label for="dup">Format</label><select id="dup"><option value="first">Same label</option><option value="second">Same label</option><optgroup label="Unavailable formats" disabled><option value="locked">Restricted option</option></optgroup></select>',edit:'duplicate'},
  replaced:{type:'gapselect',label:'Watch a replaced native selection field.',body:dropdown('gap','Format'),edit:'replaced'},
  multichex:{type:'multichoice',label:'Choose one or more sample formats.',body:radios(true),edit:'checks'},
  disabled:{type:'multianswer',label:'Inspect restricted fields.',body:`${dropdown('disabledSelect','Locked format','disabled')}${textInput('readOnly','text','readonly value="Fixed note"')}${textInput('hiddenText','text','hidden value="Private placeholder"')}<input type="hidden" id="hiddenValue" value="keep">`,edit:'disabled'},
  hiddenonly:{type:'gapselect',label:'The selection field is hidden.',body:dropdown('hiddenSelect','Hidden format','hidden'),edit:'hiddenonly'},
  missing:{type:'shortanswer',label:'Missing native field.',body:'',edit:'missing'},
  customcombo:{type:'gapselect',label:'Choose from a custom preview list.',body:'<div role="combobox" tabindex="0" aria-expanded="false" aria-label="Custom picker">Select layout</div>',edit:'native'},
  dragdrop:{type:'dragdrop',label:'Drag the sample item.',body:nativeDrag,edit:'native'},
  gapfill:{type:'gapfill',label:'Enter an example title.',body:textInput('note'),edit:'text'}
};

module.exports={target,neutralPage,questionTypes,special};
