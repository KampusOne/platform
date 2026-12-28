import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {typescript as ts} from './helpers/typescript.mjs';
const content=readFileSync(new URL('../mobile/src/lib/tutorial-study.ts',import.meta.url),'utf8');
const exports={};
runInNewContext(ts.transpileModule(content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>name==='./notebook-document'?{plainNote:text=>text}:{}});
const {sameLesson,linkedNotebook,latestLessonNote,mergeLessonNote,tutorialQuestion}=exports;
const lesson={resourceId:'r',lessonId:'l'};
const another={resourceId:'r',lessonId:'different'};
const empty={id:'book',title:'Lesson',updated:0,sources:[],chat:[{id:'chat',question:'q',text:'a',refs:[]}],outputs:[{id:'audio'}],tutorialLesson:lesson};
test('resume the exact lesson, not another part in the same resource',()=>{
 assert.equal(sameLesson(lesson,another),false);
 const book=mergeLessonNote(empty,lesson,{id:'note',name:'Lecture',text:'Worked example'},32);
 assert.equal(linkedNotebook([book],lesson),book);
 assert.equal(linkedNotebook([book],another),undefined);
 assert.equal(latestLessonNote(book,lesson).text,'Worked example');
});
test('autosave updates the note in place, preserves unrelated sources and existing notebook work',()=>{
 const saved=mergeLessonNote(empty,lesson,{id:'note',name:'Lecture',text:'First'},32);
 const pdf={id:'pdf',kind:'pdf',name:'Source',text:'pdf text',selected:true};
 const newer={...saved,sources:[pdf,...saved.sources]};
 const updated=mergeLessonNote(newer,lesson,{id:'note',name:'Lecture',text:'Second'},40);
 assert.equal(updated.sources.length,2);
 assert.equal(updated.sources[0],pdf);
 assert.equal(updated.sources[1].text,'Second');
 assert.equal(updated.chat,empty.chat);assert.equal(updated.outputs,empty.outputs);
 const other=mergeLessonNote(updated,lesson,{id:'new',name:'Another',text:'Third'},41);
 assert.equal(other.sources.length,3);assert.equal(latestLessonNote(other,lesson).id,'new');
 assert.throws(()=>mergeLessonNote(newer,lesson,{id:'pdf',name:'Wrong',text:'No'},42),/not a note/);
});
test('blank unsaved note does not generate a source; an intentional cleared existing note is persisted',()=>{
 assert.equal(mergeLessonNote(empty,lesson,{id:'blank',name:'Note',text:''},20),empty);
 const saved=mergeLessonNote(empty,lesson,{id:'note',name:'Note',text:'first'},25);
 assert.equal(mergeLessonNote(saved,lesson,{id:'note',name:'Note',text:''},26).sources[0].text,'');
});
test('Kira request has no protected video bytes or assertion of having watched it',()=>{
 assert.match(tutorialQuestion('Circuit lesson','Why?'),/not watched the lesson/);
 assert.doesNotMatch(tutorialQuestion('Circuit lesson','Why?'),/Student-provided notes/);
 assert.match(tutorialQuestion('Circuit lesson','Why?','Ohm law'),/Ohm law/);
});
test('study workspace source parses as TSX and contains real integrations',()=>{
 const component=readFileSync(new URL('../mobile/src/components/tutorial-study-workspace.tsx',import.meta.url),'utf8');
 const result=ts.transpileModule(component,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});
 assert.equal(result.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0);
 for(const pattern of [/await store.save\(next,maximum\)/,/await askNotebook\(/,/calculate\(expression/,/await importSource\(pick,owner,tier,ctrl.signal,setStage,false\)/]) assert.match(component,pattern);
});
