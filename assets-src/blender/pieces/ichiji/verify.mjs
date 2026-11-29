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
const html=`<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#39302a;color:#f6ead9;font:20px sans-serif}h1{font-size:24px;margin:20px}canvas{display:block}</style><h1>Seifu engraved one-character pieces · black / shu lacquer</h1><canvas></canvas>
<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script><script type="module">
import * as THREE from 'three';import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';import {addPieceEnvironment} from '/src/piece-lighting.js';import {shareCommonPieceMaterials} from '/src/piece-materials.js';
const manifest=${JSON.stringify(manifest)},expected=${JSON.stringify(expected)};
try{
 const renderer=new THREE.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});renderer.setSize(1600,960);renderer.setPixelRatio(1);renderer.setClearColor(0x39302a);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.15;
 const scene=new THREE.Scene();addPieceEnvironment(renderer,scene);scene.add(new THREE.HemisphereLight(0xfff3df,0x624128,2.4));const key=new THREE.DirectionalLight(0xffe5bc,3.2);key.position.set(-7,12,6);scene.add(key);const fill=new THREE.DirectionalLight(0xffc581,1.2);fill.position.set(8,6,-6);scene.add(fill);
 const camera=new THREE.OrthographicCamera(-3.3,3.3,1.98,-1.98,.1,100);camera.position.set(0,10,4.66);camera.lookAt(0,0,0);
 const sourceImage=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=reject;i.src='/authored-atlas.png';});
 function pixels(image){const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);return {data:ctx.getImageData(0,0,c.width,c.height).data,w:c.width,h:c.height};}
 const atlas=pixels(sourceImage),loader=new GLTFLoader(),reports=[],models=[],promoted=new Set(expected.map(p=>p.promotion).filter(Boolean));let totalTriangles=0;const controls={};
 const ray=new THREE.Raycaster();
 for(let i=0;i<manifest.pieces.length;i++){
  const piece=manifest.pieces[i],canonical=expected[i],profile=manifest.shapeProfiles[piece.shapeProfile],fit=manifest.letteringFits[piece.id],proof=manifest.surfaceEvidence[piece.id];
  if(JSON.stringify(piece)!==JSON.stringify(canonical))throw Error(piece.id+': source registry changed');
  const gltf=await loader.loadAsync('/models/'+piece.exportFile),meshes=[],materials=[];gltf.scene.updateMatrixWorld(true);gltf.scene.traverse(o=>{if(o.isMesh){meshes.push(o);materials.push(...(Array.isArray(o.material)?o.material:[o.material]));}});
  const carved=materials.find(m=>m.name==='Carved_'+piece.id),wood=materials.find(m=>m.name==='Honey_Wood');
  if(!carved?.map||!carved.roughnessMap||!carved.normalMap||!wood?.map||carved.transparent||carved.metalness!==0)throw Error(piece.id+': incomplete opaque portable PBR');
  const tex=pixels(carved.map.image),rough=pixels(carved.roughnessMap.image),woodPixels=pixels(wood.map.image);
  let projectedUvProbes=0;
  for(const mesh of meshes.filter(m=>m.material===carved)){
   const position=mesh.geometry.attributes.position,uv=mesh.geometry.attributes.uv;
   for(let j=0;j<position.count;j++){
    const point=new THREE.Vector3().fromBufferAttribute(position,j).applyMatrix4(mesh.matrixWorld);
    if(Math.abs(uv.getX(j)-(point.x/profile.width+.5))>1e-6||Math.abs(uv.getY(j)-(.5+point.z/profile.length))>1e-6)throw Error(piece.id+': actual mesh UV differs from source projection');projectedUvProbes++;
   }
  }

  const expectedRGB=promoted.has(piece.id)?[166,50,0]:[0,0,0],u=piece.atlasUVBounds;let exactPigment=0,coverageProbes=0;
  for(let y=2;y<tex.h-2;y+=3)for(let x=2;x<tex.w-2;x+=3){
   const wx=((x+.5)/tex.w-.5)*profile.width,wy=(.5-(y+.5)/tex.h)*profile.length;
   const px=(wx-fit.planeBounds[0])/fit.unitsPerPixel-.5,py=(wy-fit.planeBounds[1])/fit.unitsPerPixel-.5;
   function sourceAlpha(dx,dy){const xx=Math.floor(px)+dx,yy=Math.floor(py)+dy,w=Math.round((u[2]-u[0])*atlas.w),h=Math.round((u[3]-u[1])*atlas.h);if(xx<0||yy<0||xx>=w||yy>=h)return 0;const ax=Math.round(u[0]*atlas.w)+xx,ay=atlas.h-1-Math.round(u[1]*atlas.h)-yy;return atlas.data[(ay*atlas.w+ax)*4+3]/255;}
   const tx=px-Math.floor(px),ty=py-Math.floor(py),coverage=(sourceAlpha(0,0)*(1-tx)+sourceAlpha(1,0)*tx)*(1-ty)+(sourceAlpha(0,1)*(1-tx)+sourceAlpha(1,1)*tx)*ty;
   const blue=tex.data[(y*tex.w+x)*4+2]/255;
   if(blue<.43*(1-coverage)-.008||blue>.50*(1-coverage)+.008)throw Error(piece.id+': composite silhouette differs from canonical native alpha');coverageProbes++;
   const ax=Math.round(u[0]*atlas.w+px),ay=atlas.h-1-Math.round(u[1]*atlas.h+py);
   if(ax<1||ay<1||ax>=atlas.w-1||ay>=atlas.h-1)continue;
   let full=true;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if(atlas.data[((ay+dy)*atlas.w+ax+dx)*4+3]!==255)full=false;
   if(full){const j=(y*tex.w+x)*4;if(expectedRGB.some((v,k)=>Math.abs(tex.data[j+k]-v)>1))throw Error(piece.id+': decoded pigment differs '+Array.from(tex.data.slice(j,j+3)));if(Math.abs(rough.data[j+1]/255-.18)>.006)throw Error(piece.id+': lacquer roughness');exactPigment++;}
  }
  if(exactPigment<20)throw Error(piece.id+': no canonical pigment probes');
  function variance(axis,pixels=woodPixels){let sum=0;for(let j=100;j<900;j++){const a=axis==='x'?(500*1024+j)*4:(j*1024+500)*4;const b=axis==='x'?a+4:a+4096;sum+=Math.abs(pixels.data[a]-pixels.data[b]);}return sum/800;}
  function checkGrain(pixels){const across=variance('x',pixels),along=variance('y',pixels);if(across<.1||across<along*2)throw Error('Missing longitudinal fine wood grain');return {across,along};}
  const {across,along}=checkGrain(woodPixels);
  if(i===0){try{checkGrain({data:new Uint8ClampedArray(1024*1024*4).fill(128)});}catch{controls.noGrainRejected=true;}if(!controls.noGrainRejected)throw Error('No-grain control passed');}
  const box=new THREE.Box3().setFromObject(gltf.scene),size=box.getSize(new THREE.Vector3());if(Math.abs(box.min.y)>1e-6||Math.abs(size.x-profile.width)>.012||Math.abs(size.z-profile.length)>.012)throw Error(piece.id+': profile/origin');
  let triangles=0;for(const mesh of meshes)triangles+=(mesh.geometry.index?.count??mesh.geometry.attributes.position.count)/3;totalTriangles+=triangles;
  function cavityDepth(point){const [x,y]=point;ray.set(new THREE.Vector3(x,1,-y),new THREE.Vector3(0,-1,0));const hit=ray.intersectObject(gltf.scene,true)[0];if(!hit)throw Error(piece.id+': missing surface hit');const top=profile.baseThickness+(y/profile.length+.5)*(profile.tipThickness-profile.baseThickness);return top-hit.point.y;}
  function checkFloors(){for(const point of proof.floorProbes)if(cavityDepth(point)<.0077)throw Error(piece.id+': intact top blocks cavity');}
  checkFloors();
  if(i===3){const geometry=new THREE.PlaneGeometry(profile.width,profile.length);geometry.rotateX(-Math.PI/2);const positions=geometry.attributes.position;for(let k=0;k<positions.count;k++){const y=-positions.getZ(k);positions.setY(k,profile.baseThickness+(y/profile.length+.5)*(profile.tipThickness-profile.baseThickness));}const intact=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));gltf.scene.add(intact);gltf.scene.updateMatrixWorld(true);try{checkFloors();}catch{controls.flatTopRejected=true;}gltf.scene.remove(intact);geometry.dispose();intact.material.dispose();if(!controls.flatTopRejected)throw Error('Flat-top control passed');}
  for(const probe of proof.componentProbes)if(cavityDepth(probe.point)<probe.expectedDepth*.5)throw Error(piece.id+': native cut component lost');
  for(const point of proof.counterProbes)if(Math.abs(cavityDepth(point))>1e-6)throw Error(piece.id+': counter not raised wood');
  reports.push({id:piece.id,inkRole:promoted.has(piece.id)?'promoted':'normal',decodedPigmentRGB:expectedRGB,exactPigmentProbes:exactPigment,canonicalCoverageProbes:coverageProbes,projectedUvProbes,triangles,meshes:meshes.length,textures:materials.reduce((n,m)=>n+Number(Boolean(m.map))+Number(Boolean(m.normalMap))+Number(Boolean(m.roughnessMap)),0),floorProbes:proof.floorProbes.length,raisedCounters:proof.counterProbes.length,cutComponents:proof.componentProbes.length,grain:{across,along},flatBottom:Math.abs(box.min.y)<1e-6});
  gltf.scene.position.set((i%5-2)*1.27,0,(Math.floor(i/5)-1)*1.28);scene.add(gltf.scene);models.push(gltf.scene);
 }
 const sharedResources=shareCommonPieceMaterials(models);
 const actualCommon=new Set(),actualTextures=new Set(),actualCarved=new Set();
 models.forEach(model=>model.traverse(object=>{if(!object.isMesh)return;const m=object.material;if(['Honey_Wood','Honey_Endgrain'].includes(m.name)){actualCommon.add(m);[m.map,m.normalMap,m.roughnessMap].forEach(t=>actualTextures.add(t));}else actualCarved.add(m);}));
 if(actualCommon.size!==2||actualTextures.size!==6||actualCarved.size!==15)throw Error('Common GPU resources not shared or carved materials lost identity');
 renderer.render(scene,camera);
 window.renderSide=()=>{models.forEach((m,i)=>{m.visible=i===0||i===8;if(m.visible)m.position.set(0,0,i===0?-.65:.65);});camera.left=-1.5;camera.right=1.5;camera.top=.9;camera.bottom=-.9;camera.position.set(-6,.5,0);camera.lookAt(0,.1,0);camera.updateProjectionMatrix();renderer.render(scene,camera);};
 window.renderMacro=()=>{models.forEach((m,i)=>{m.visible=i===3||i===10;if(m.visible)m.position.set(i===3?-.5:.5,0,0);});camera.left=-1;camera.right=1;camera.top=.65;camera.bottom=-.65;camera.position.set(-.75,2.4,3);camera.lookAt(0,.1,0);camera.updateProjectionMatrix();renderer.render(scene,camera);};
 window.result={ok:true,loader:'Three.js GLTFLoader',pieces:reports,totalTriangles,sharedResources,commonMaterialImageContentsEqual:true,environment:'procedural RoomEnvironment PMREM',controls};
}catch(error){window.result={ok:false,error:String(error),stack:error.stack};}
</script>`;
const server=http.createServer(async(req,res)=>{try{let filename;if(req.url==='/'){res.setHeader('content-type','text/html');res.end(html);return;}if(req.url==='/authored-atlas.png')filename=path.join(source,'glyph-atlas.png');else if(req.url.startsWith('/vendor/'))filename=path.join(root,'node_modules',req.url.slice(8));else if(req.url.startsWith('/src/'))filename=path.join(root,req.url.slice(1));else if(req.url.startsWith('/models/'))filename=path.join(root,'public/models/pieces/ichiji',req.url.slice(8));else throw Error('Unknown route');res.setHeader('content-type',filename.endsWith('.js')?'text/javascript':filename.endsWith('.glb')?'model/gltf-binary':'application/octet-stream');res.end(await fs.readFile(filename));}catch(error){res.writeHead(404);res.end(String(error));}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{const page=await browser.newPage({viewport:{width:1600,height:1030}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.result,undefined,{timeout:180000});const result=await page.evaluate(()=>window.result);result.browserErrors=errors;await fs.writeFile(path.join(source,'verification.json'),JSON.stringify(result,null,2)+'\n');await page.screenshot({path:path.join(source,'browser-contact-sheet.png')});if(!result.ok||errors.length)throw Error(JSON.stringify(result));await page.evaluate(()=>window.renderSide());await page.screenshot({path:path.join(source,'browser-side-profile.png')});await page.evaluate(()=>window.renderMacro());await page.screenshot({path:path.join(source,'browser-carved-macro.png')});console.log(JSON.stringify({ok:true,pieces:result.pieces.length,triangles:result.totalTriangles}));}finally{await browser.close();server.close();}
