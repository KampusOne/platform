import {test} from "node:test";
import assert from "node:assert/strict";
import {originalStyle,storyCanvas,palettes,storyFontSize} from "../src/lib/story-appearance.ts";
test("the viewer and editor share every authored background, highlight and placement",()=>{
  for (const background of Object.keys(palettes)) {
    const style={...originalStyle,background,ink:"gold",position:"bottom",face:"script",plate:true};
    const editor=storyCanvas(style,null,true);
    const viewer=storyCanvas(JSON.parse(JSON.stringify(style)),"paper",true);
    assert.deepEqual(editor,viewer);
    assert.deepEqual(viewer.background,palettes[background]);
    assert.equal(viewer.position,"flex-end");
    assert.equal(viewer.style.face,"script");
    assert.notEqual(viewer.plate,"transparent");
  }
});
test("old white stories never inherit the receiving account’s device appearance",()=>{
  for (const palette of ["paper",null,undefined]) {
    const canvas=storyCanvas(undefined,palette,false);
    assert.deepEqual(canvas.background,["#FFFFFF","#FFFFFF"]);
    assert.equal(canvas.dark,false);
    assert.equal(canvas.text,"#221B18");
  }
});
test("long text scales down on compact phones",()=>{
  assert.ok(storyFontSize(originalStyle,400,320,620)<storyFontSize(originalStyle,28,320,620));
});
