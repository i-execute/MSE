'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');const inventory=JSON.parse(read('Server/layer1-question-types.json'));
const values=(source,pattern)=>{const block=source.match(pattern);assert.ok(block);return [...block[1].matchAll(/'([a-z]+)'/g)].map(x=>x[1])};
test('Layer 1 declared taxonomy remains distinct from the versioned Moodle core display inventory',()=>{
 const backend=values(read('Server/mse-router.js'),/const LAYER_1_TYPES = new Set\(\[([\s\S]*?)\]\)/),extension=values(read('Extensions/src/mse-ui.js'),/var LAYER_1_TYPES = \[([\s\S]*?)\]/);
 assert.deepEqual(backend,inventory.mse_layer1_declared);assert.deepEqual(extension,inventory.mse_layer1_declared);assert.equal(new Set(backend).size,18);assert.equal(new Set(inventory.moodle_core_5_3).size,17);
 assert.deepEqual(inventory.moodle_core_5_3.filter(x=>!backend.includes(x)).sort(),[...inventory.core_not_in_layer1].sort());
 assert.deepEqual(backend.filter(x=>!inventory.moodle_core_5_3.includes(x)).sort(),[...inventory.layer1_not_core_names].sort());
 const unsupported=read('Extensions/src/mse-ui.js').match(/var UNSUPPORTED = \{([\s\S]*?)\};/)[1];assert.deepEqual([...inventory.layer1_unsupported_ui].sort(),[...unsupported.matchAll(/^\s*([a-z]+):/gm)].map(x=>x[1]).filter(x=>backend.includes(x)).sort());
});

test('Every documented core type and every declared Layer 1 label has a distinct local presentation path',()=>{
 const modes=inventory.local_presentation;
 const manual=modes.manual_visible_controls,native=modes.native_interaction,info=modes.information_only;
 const all=[...manual,...native,...info],union=[...new Set([...inventory.moodle_core_5_3,...inventory.mse_layer1_declared])].sort();
 assert.equal(new Set(all).size,all.length);
 assert.deepEqual([...all].sort(),union);
 assert.deepEqual(info,['description']);
 assert.ok(manual.includes('randomsamatch'));
 assert.ok(!inventory.mse_layer1_declared.includes('randomsamatch'));
 assert.ok(!inventory.mse_layer1_declared.includes('ordering'));
 assert.ok(native.includes('ddwtos'));
 assert.ok(!inventory.layer1_unsupported_ui.includes('ddwtos'));
 const source=read('Extensions/src/mse-ui.js');
 const nativeRegistry=source.match(/var NATIVE_QUESTION_TYPES = \{([\s\S]*?)\};/);
 assert.ok(nativeRegistry,'Separate native-interaction registry is required');
 const keys=[...nativeRegistry[1].matchAll(/(?:^|,)\s*([a-z]+)\s*:/g)].map(x=>x[1]).sort();
 assert.deepEqual(keys,[...native].sort());
});
