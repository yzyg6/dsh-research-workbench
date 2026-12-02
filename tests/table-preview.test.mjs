import assert from 'node:assert/strict';
import test from 'node:test';
import { tablePreview } from '../src/shared/table-preview.mjs';

test('tabular previews preserve delimiters inside quoted fields, escaped quotes and significant whitespace', () => {
  assert.deepEqual(tablePreview('\uFEFFname\tnote\r\n甲\t"a\tb"\r\n', 'data.TSV').rows, [['name','note'],['甲','a\tb']]);
  assert.deepEqual(tablePreview('name,note\r\n"甲,乙","a""b\nc"\n  x  ,', 'data.csv').rows, [['name','note'],['甲,乙','a"b\nc'],['  x  ','']]);
});

test('preview caps count whole records and do not present a truncated row as data', () => {
  const text = 'head\n"a\nb"\ntail';
  assert.equal(text.slice(0,tablePreview(text,'data.csv',{limit:2}).end),'head\n"a\nb"\n');
  assert.deepEqual(tablePreview(text,'data.csv',{complete:false}).rows,[['head'],['a\nb']]);
  assert.deepEqual(tablePreview('','data.csv').rows,[]);
});
