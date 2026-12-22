import {test} from 'node:test';
import assert from 'node:assert/strict';
import {THREE as T} from '../../dist/robotics/vendor/three-robotics.mjs';
import {measureAssembly,drawingViews} from '../../dist/robotics/assembly-drawing.mjs';
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-4,`${actual} != ${expected}`);
test('measurement follows the actual geometry and nested transforms',()=>{
  const assembly=new T.Group(),sub=new T.Group();sub.position.set(.03,0,0);assembly.add(sub);
  const mesh=new T.Mesh(new T.BoxGeometry(.12,.03,.08));sub.add(mesh);
  const result=measureAssembly(assembly);near(result.mm.length,120);near(result.mm.width,80);near(result.mm.height,30);near(result.center.x,.03);
  mesh.rotation.y=Math.PI/2;const rotated=measureAssembly(assembly);near(rotated.mm.length,80);near(rotated.mm.width,120);
});
test('all orthographic views use consistent model dimensions',()=>{
  const views=drawingViews(new T.Vector3(.2,.07,.15));assert.deepEqual(views.map(v=>[v.name,v.w,v.h]),[['TOP',.2,.15],['FRONT',.15,.07],['SIDE',.2,.07]]);
});
