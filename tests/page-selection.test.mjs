import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePageSelection,originalPageNumber,hasPreviousPage} from '../site/page-selection.mjs';

test('頁碼可用範圍、全形標點與單頁，排序去重；留空表示全部',()=>{
  assert.deepEqual(parsePageSelection('18, １－３、５, 2',18),[1,2,3,5,18]);
  assert.deepEqual(parsePageSelection('',3),[1,2,3]);
  assert.deepEqual(parsePageSelection('全部頁面',2),[1,2]);
  assert.deepEqual(parsePageSelection('2–3',3),[2,3]);
});
test('不接受零、越界、反向範圍與無效輸入',()=>{
  for(const input of ['0','19','3-1','1,','1.5','1 2','-1','1-2-3','1e2'])assert.throws(()=>parsePageSelection(input,18),/頁碼/);
});
test('舊暫存仍用原順序；選頁後只將原檔相鄰頁視為上一頁',()=>{
  const paper={pages:[{originalPageNumber:2},{originalPageNumber:3},{originalPageNumber:18}]};
  assert.equal(originalPageNumber(paper,2),18);
  assert.equal(hasPreviousPage(paper,1),true);assert.equal(hasPreviousPage(paper,2),false);
  assert.equal(hasPreviousPage(paper,0),false);
  assert.equal(originalPageNumber({pages:[{},{}]},1),2);
});
