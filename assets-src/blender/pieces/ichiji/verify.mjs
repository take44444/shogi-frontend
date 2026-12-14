import http from 'node:http';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const source=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(source,'../../../..');
const manifest=JSON.parse(await fs.readFile(path.join(root,'public/models/pieces/ichiji/manifest.json')));
const expected=JSON.parse(await fs.readFile(path.join(source,'pieces.json')));
if(createHash('sha256').update(await fs.readFile(path.join(source,'glyph-atlas.png'))).digest('hex')!=='4bc41f5e7c4fe12db8e72e04ef7abc6a67436ebe407ef95515ded797e2dc1cc9')throw Error('Authored atlas changed');
const commonFingerprints=new Map();
for(const piece of manifest.pieces){
 const data=await fs.readFile(path.join(root,'public/models/pieces/ichiji',piece.exportFile));
 const length=data.readUInt32LE(12),document=JSON.parse(data.subarray(20,20+length)),binary=data.subarray(28+length);
 const imageHash=index=>{const texture=document.textures[index],image=document.images[texture.source],view=document.bufferViews[image.bufferView];return {imageSha256:createHash('sha256').update(binary.subarray(view.byteOffset??0,(view.byteOffset??0)+view.byteLength)).digest('hex'),mimeType:image.mimeType,sampler:document.samplers[texture.sampler]};};
 function resolved(value){if(Array.isArray(value))return value.map(resolved);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,key==='index'?imageHash(item):resolved(item)]));return value;}
 for(const material of document.materials.filter(m=>['Honey_Wood','Honey_Endgrain'].includes(m.name))){
  const fingerprint=JSON.stringify(resolved(material));
  if(commonFingerprints.has(material.name)&&commonFingerprints.get(material.name)!==fingerprint)throw Error(piece.id+': common material/image contents differ');
  commonFingerprints.set(material.name,fingerprint);
 }
}
if(commonFingerprints.size!==2)throw Error('Missing canonical common materials');
const html=`<!doctype html><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script><script type="module">
import * as THREE from 'three';import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';import {shareCommonPieceMaterials} from '/src/piece-materials.js';
const manifest=${JSON.stringify(manifest)},expected=${JSON.stringify(expected)};
try{
 const sourceImage=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=reject;i.src='/authored-atlas.png';});
 function pixels(image){const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);return {data:ctx.getImageData(0,0,c.width,c.height).data,w:c.width,h:c.height};}
 const atlas=pixels(sourceImage),loader=new GLTFLoader(),models=[],promoted=new Set(expected.map(p=>p.promotion).filter(Boolean));let totalTriangles=0;const controls={};
 const normalHashes = new Map();
 for(let i=0;i<manifest.pieces.length;i++){
  const piece=manifest.pieces[i],canonical=expected[i],profile=manifest.shapeProfiles[piece.shapeProfile],fit=manifest.letteringFits[piece.id];
  if(JSON.stringify(piece)!==JSON.stringify(canonical))throw Error(piece.id+': source registry changed');
  const gltf=await loader.loadAsync('/models/'+piece.exportFile),meshes=[],materials=[];gltf.scene.updateMatrixWorld(true);gltf.scene.traverse(o=>{if(o.isMesh){meshes.push(o);materials.push(...(Array.isArray(o.material)?o.material:[o.material]));}});
  for (const material of materials) {
   const intensity = material.specularIntensity ?? 1;
   if (!material.isMeshPhysicalMaterial || Math.abs(intensity - .15) > 1e-6) {
    throw Error(piece.id + ': ' + material.name + ' has specular intensity ' + intensity + ', expected 0.15');
   }
  }
  const painted=materials.find(m=>m.name==='Painted_'+piece.id),wood=materials.find(m=>m.name==='Honey_Wood');
  if(!painted?.map||painted.roughnessMap||!painted.normalMap||!wood?.map||painted.transparent||painted.metalness!==0||Math.abs(painted.roughness-.46)>1e-6)throw Error(piece.id+': incomplete opaque painted material');
  const tex=pixels(painted.map.image),woodPixels=pixels(wood.map.image);
  const normalHash = String(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels(painted.normalMap.image).data)));
  const matchingShape = normalHashes.get(piece.shapeProfile);
  if (matchingShape && matchingShape !== normalHash) throw Error(piece.id + ': normal map varies with lettering on the same shape');
  normalHashes.set(piece.shapeProfile, normalHash);
  for(const mesh of meshes.filter(m=>m.material===painted)){
   const position=mesh.geometry.attributes.position,uv=mesh.geometry.attributes.uv;
   for(let j=0;j<position.count;j++){
    const point=new THREE.Vector3().fromBufferAttribute(position,j).applyMatrix4(mesh.matrixWorld);
    if(Math.abs(uv.getX(j)-(point.x/profile.width+.5))>1e-6||Math.abs(uv.getY(j)-(.5+point.z/profile.length))>1e-6)throw Error(piece.id+': actual mesh UV differs from source projection');
    const top=profile.baseThickness+(.5-point.z/profile.length)*(profile.tipThickness-profile.baseThickness);
    if(Math.abs(top-point.y)>1e-6)throw Error(piece.id+': painted face is not planar');
   }
  }

  const expectedRGB=promoted.has(piece.id)?[166,50,0]:[0,0,0],u=piece.atlasUVBounds;let exactPigment=0;
  for(let y=2;y<tex.h-2;y+=3)for(let x=2;x<tex.w-2;x+=3){
   const wx=((x+.5)/tex.w-.5)*profile.width,wy=(.5-(y+.5)/tex.h)*profile.length;
   const px=(wx-fit.planeBounds[0])/fit.unitsPerPixel-.5,py=(wy-fit.planeBounds[1])/fit.unitsPerPixel-.5;
   function sourceAlpha(dx,dy){const xx=Math.floor(px)+dx,yy=Math.floor(py)+dy,w=Math.round((u[2]-u[0])*atlas.w),h=Math.round((u[3]-u[1])*atlas.h);if(xx<0||yy<0||xx>=w||yy>=h)return 0;const ax=Math.round(u[0]*atlas.w)+xx,ay=atlas.h-1-Math.round(u[1]*atlas.h)-yy;return atlas.data[(ay*atlas.w+ax)*4+3]/255;}
   const tx=px-Math.floor(px),ty=py-Math.floor(py),coverage=(sourceAlpha(0,0)*(1-tx)+sourceAlpha(1,0)*tx)*(1-ty)+(sourceAlpha(0,1)*(1-tx)+sourceAlpha(1,1)*tx)*ty;
   const offset=(y*tex.w+x)*4;
   const expectedGreen=woodPixels.data[offset+1]*(1-coverage)+expectedRGB[1]*coverage;
   if(Math.abs(tex.data[offset+1]-expectedGreen)>12)throw Error(piece.id+': painted silhouette differs from canonical native alpha');
   const ax=Math.round(u[0]*atlas.w+px),ay=atlas.h-1-Math.round(u[1]*atlas.h+py);
   if(ax<1||ay<1||ax>=atlas.w-1||ay>=atlas.h-1)continue;
   let full=true;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if(atlas.data[((ay+dy)*atlas.w+ax+dx)*4+3]!==255)full=false;
   if(full){if(expectedRGB.some((v,k)=>Math.abs(tex.data[offset+k]-v)>1))throw Error(piece.id+': decoded pigment differs '+Array.from(tex.data.slice(offset,offset+3)));exactPigment++;}
  }
  if(exactPigment<20)throw Error(piece.id+': no canonical pigment probes');
  function variance(axis,pixels=woodPixels){let sum=0;for(let j=100;j<900;j++){const a=axis==='x'?(500*1024+j)*4:(j*1024+500)*4;const b=axis==='x'?a+4:a+4096;sum+=Math.abs(pixels.data[a]-pixels.data[b]);}return sum/800;}
  function checkGrain(pixels){const across=variance('x',pixels),along=variance('y',pixels);if(across<.1||across<along*2)throw Error('Missing longitudinal fine wood grain');}
  checkGrain(woodPixels);
  if(i===0){try{checkGrain({data:new Uint8ClampedArray(1024*1024*4).fill(128)});}catch{controls.noGrainRejected=true;}if(!controls.noGrainRejected)throw Error('No-grain control passed');}
  const box=new THREE.Box3().setFromObject(gltf.scene),size=box.getSize(new THREE.Vector3());if(Math.abs(box.min.y)>1e-6||Math.abs(size.x-profile.width)>.012||Math.abs(size.z-profile.length)>.012)throw Error(piece.id+': profile/origin');
  let triangles=0;for(const mesh of meshes)triangles+=(mesh.geometry.index?.count??mesh.geometry.attributes.position.count)/3;totalTriangles+=triangles;
  models.push(gltf.scene);
 }
 shareCommonPieceMaterials(models);
 const actualCommon=new Set(),actualTextures=new Set(),actualPainted=new Set();
 models.forEach(model=>model.traverse(object=>{if(!object.isMesh)return;const m=object.material;if(['Honey_Wood','Honey_Endgrain'].includes(m.name)){actualCommon.add(m);[m.map,m.normalMap,m.roughnessMap].forEach(t=>actualTextures.add(t));}else actualPainted.add(m);}));
 if(actualCommon.size!==2||actualTextures.size!==6||actualPainted.size!==15)throw Error('Common GPU resources not shared or painted materials lost identity');
 window.result={ok:true,pieces:models.length,totalTriangles};
}catch(error){window.result={ok:false,error:String(error),stack:error.stack};}
</script>`;
const server=http.createServer(async(req,res)=>{try{let filename;if(req.url==='/'){res.setHeader('content-type','text/html');res.end(html);return;}if(req.url==='/authored-atlas.png')filename=path.join(source,'glyph-atlas.png');else if(req.url.startsWith('/vendor/'))filename=path.join(root,'node_modules',req.url.slice(8));else if(req.url.startsWith('/src/'))filename=path.join(root,req.url.slice(1));else if(req.url.startsWith('/models/'))filename=path.join(root,'public/models/pieces/ichiji',req.url.slice(8));else throw Error('Unknown route');res.setHeader('content-type',filename.endsWith('.js')?'text/javascript':filename.endsWith('.glb')?'model/gltf-binary':'application/octet-stream');res.end(await fs.readFile(filename));}catch(error){res.writeHead(404);res.end(String(error));}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.waitForFunction(() => window.result, undefined, { timeout: 180000 });
  const result = await page.evaluate(() => window.result);
  if (!result.ok || errors.length) throw Error(JSON.stringify({ ...result, errors }));
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
  server.close();
}
