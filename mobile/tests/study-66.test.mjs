import {test} from 'node:test';
import assert from 'node:assert/strict';
import {strToU8,zipSync} from 'fflate';
import {officeTables} from '../src/lib/result-office.ts';
import {pairedResults} from '../src/lib/result-grid.ts';
import {reviewResultText} from '../src/lib/study-scan.ts';
import {calendarBreaks,breakAt,withBreaks} from '../src/lib/class-breaks.ts';
import {prepareGradePlannerImport} from '../src/lib/grade-import.ts';
import {audioDirection} from '../src/lib/kira-audio.ts';
import {notebookInput} from '../src/lib/study-notebook.ts';
const scale={A:5,B:4,C:3,D:2,E:1,F:0};
test('sparse Excel rows keep a blank grade, actual units and absence, skipping the aggregate',()=>{
 const workbook=zipSync({'xl/sharedStrings.xml':strToU8('<sst><si><t>ABS</t></si></sst>'),'xl/worksheets/sheet1.xml':strToU8(
 '<row><c r="A1" t="inlineStr"><is><t>S/N</t></is></c><c r="B1" t="inlineStr"><is><t>HIS101(1)</t></is></c><c r="C1" t="inlineStr"><is><t>HIS102(3)</t></is></c><c r="D1" t="inlineStr"><is><t>BIO100(2)</t></is></c><c r="E1" t="inlineStr"><is><t>CGPA</t></is></c></row>'+
 '<row><c r="A2"><v>14</v></c><c r="B2" t="s"><v>0</v></c><c r="D2" t="inlineStr"><is><t>A</t></is></c><c r="E2"><v>4.75</v></c></row>')});
 const [txt]=officeTables(workbook,'xlsx');
 const {courses}=reviewResultText(txt,scale,14);
 assert.deepEqual(courses.map(x=>[x.grade,x.units]),[['ABS',1],[null,3],['A',2]]);
 assert.equal(prepareGradePlannerImport(courses,scale).rows[0].gradePoint,0);
 assert.equal(reviewResultText(txt,scale,15).courses.length,0);
});
test('Word table and quoted CSV retain grade columns',()=>{
 const data=[['S/N','ENG101(3)','ART112(1)'],['9','D','ABS'],['10','A','B']];
 const xml='<w:tbl>'+data.map(row=>'<w:tr>'+row.map(x=>'<w:tc><w:p><w:t>'+x+'</w:t></w:p></w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
 const doc=zipSync({'word/document.xml':strToU8(xml)});
 const csv=strToU8(data.map(r=>r.map(x=>'"'+x+'"').join(',')).join('\n'));
 for(const text of [...officeTables(doc,'docx'),...officeTables(csv,'csv')]){
  const result=reviewResultText(text,scale,9);
  assert.deepEqual(result.courses.map(c=>c.grade),['D','ABS']);
 }
});
test('uncertain wide B is held for review and alternate scan can fill only a matching heading',()=>{
 const text=pairedResults('MAT100 (1) B\nENG120(2) ?\nART100(3) ?',4,3,'MAT100(1) A\nENG120(2) F\nART120(3) C',new Set([0]));
 assert.deepEqual(reviewResultText(text,scale,4).courses.map(c=>c.grade),[null,'F',null]);
});
test('breaks are inclusive, skip resumption, and leave personal alarms untouched',()=>{
 const dates=calendarBreaks(['Christmas break','Resumption after Christmas break'].map(title=>({title,starts_on:'2026-12-20',ends_on:'2027-01-04'})));
 assert.equal(dates.length,1);
 assert.ok(breakAt(dates,'2026-12-20')&&breakAt(dates,'2027-01-04'));
 assert.equal(breakAt(dates,'2027-01-05'),undefined);
 const personal={time:'07:00'};
 assert.equal(withBreaks(personal,dates),personal);
 assert.deepEqual(withBreaks({...personal,timetable_entry_id:'id'},dates).holiday_ranges,[{start:'2026-12-20',finish:'2027-01-04'}]);
 assert.deepEqual(withBreaks({time:'23:55',class_starts_at:'00:10',timetable_entry_id:'id'},dates).holiday_ranges,[{start:'2026-12-19',finish:'2027-01-03'}]);
});
test('focus and podcast style survive chapter changes without discarding the required tool prompt',()=>{
 const book={sources:[{id:'1',kind:'note',selected:true,name:'Photosynthesis',text:'Light energy and ATP. '.repeat(30)}],chat:[]};
 const result=notebookInput(book,'cards','Work through photosynthesis.');
 assert.match(result.prompt,/^Return only six short study flashcards/);
 assert.match(result.prompt,/Work through photosynthesis/);
 assert.match(audioDirection({minutes:4,partMinutes:2,format:'podcast',direction:'Debate a real tradeoff.'},2,[]),/Debate a real tradeoff/);
});
