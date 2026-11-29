import http from 'node:http';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const source = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(source, '../../../..');
const vendor = path.join(root, 'node_modules');
const manifest = JSON.parse(await fs.readFile(path.join(root, 'public/models/pieces/ichiji/manifest.json')));
const expectedPieces = JSON.parse(await fs.readFile(path.join(source, 'pieces.json')));
if(createHash('sha256').update(await fs.readFile(path.join(source,'glyph-atlas.png'))).digest('hex')!=='4bc41f5e7c4fe12db8e72e04ef7abc6a67436ebe407ef95515ded797e2dc1cc9')throw Error('Authored Seifu atlas changed');
const palette = JSON.parse(await fs.readFile(path.join(source, 'ink-palette.json')));
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#39302a;color:#f6ead9;font:20px sans-serif}h1{font-size:24px;margin:20px}#labels{position:absolute;inset:0;display:grid;grid-template-columns:repeat(5,1fr);grid-template-rows:repeat(3,1fr);pointer-events:none}#labels div{display:flex;align-items:end;justify-content:center;padding-bottom:0px}canvas{display:block}</style><h1>Seifu one-character GLBs · normal black / promoted shu</h1><div style="position:relative"><canvas></canvas><div id="labels"></div></div>
<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
const manifest=${JSON.stringify(manifest)}, expectedPieces=${JSON.stringify(expectedPieces)}, palette=${JSON.stringify(palette)};
try {
const renderer=new THREE.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
renderer.setSize(1600,960);renderer.setPixelRatio(1);renderer.setClearColor(0x39302a);
renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
const scene=new THREE.Scene();scene.add(new THREE.HemisphereLight(0xffffff,0x806044,3));
const light=new THREE.DirectionalLight(0xffeed7,3);light.position.set(-3,8,5);scene.add(light);
const camera=new THREE.OrthographicCamera(-3.3,3.3,1.98,-1.98,.1,100);camera.position.set(0,10,4.66);camera.lookAt(0,0,0);
const authoredImage=await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=reject;image.src='/authored-atlas.png';});
const authoredCanvas=document.createElement('canvas');authoredCanvas.width=authoredImage.width;authoredCanvas.height=authoredImage.height;const authoredCtx=authoredCanvas.getContext('2d');authoredCtx.drawImage(authoredImage,0,0);const authoredPixels=authoredCtx.getImageData(0,0,authoredImage.width,authoredImage.height).data;
const loader=new GLTFLoader(), reports=[], profileMeshes=new Map(), models=[];
const promotedIds=new Set(expectedPieces.map(p=>p.promotion).filter(Boolean));
if(promotedIds.size!==6||expectedPieces.length-promotedIds.size!==9)throw Error('Incorrect 6/9 ink split');
const shu=new THREE.Color(palette.promoted.srgbHex);
if(!(shu.r>shu.g&&shu.g>shu.b&&shu.b>=0))throw Error('Palette must be orange-leaning shu');
const byId=new Map(manifest.pieces.map(p=>[p.id,p]));
if(byId.get('King').shapeProfile!==byId.get('Jewel').shapeProfile)throw Error('King/Jewel profile mismatch');
for(const piece of manifest.pieces)if(piece.promotion&&piece.shapeProfile!==byId.get(piece.promotion).shapeProfile)throw Error(piece.id+': promotion profile mismatch');
for(let i=0;i<manifest.pieces.length;i++){
 const piece=manifest.pieces[i],gltf=await loader.loadAsync('/models/'+piece.exportFile);
 const box=new THREE.Box3().setFromObject(gltf.scene),size=box.getSize(new THREE.Vector3());
 const meshes=[],materials=[],textures=new Set();
 gltf.scene.traverse(o=>{if(o.isMesh){meshes.push(o);for(const m of Array.isArray(o.material)?o.material:[o.material]){materials.push(m);if(m.map)textures.add(m.map);}}});
 const ink=materials.find(m=>m.map&&m.transparent);
 if(meshes.length!==2||!ink||textures.size<1)throw Error(piece.id+': missing native textured alpha ink');
 const profile=manifest.shapeProfiles[piece.shapeProfile];
 const wood=meshes.find(m=>m.name.endsWith('_Wood')),inkMesh=meshes.find(m=>m.name.endsWith('_Ink'));
 const vertices=wood.geometry.attributes.position,points=[];
 for(let j=0;j<vertices.count;j++)points.push(new THREE.Vector3().fromBufferAttribute(vertices,j).applyMatrix4(wood.matrixWorld));
 const woodBox=new THREE.Box3().setFromPoints(points),woodSize=woodBox.getSize(new THREE.Vector3());
 if(Math.abs(woodSize.x-profile.width)>.012||Math.abs(woodSize.z-profile.length)>.012||Math.abs(woodSize.y-profile.baseThickness)>.012||Math.abs(woodBox.min.y)>1e-6||woodSize.x>=1||woodSize.z>=1.09697)throw Error(piece.id+': invalid geometry '+JSON.stringify({size:woodSize,min:woodBox.min,profile}));
 const hw=profile.width/2,hl=profile.length/2,sx=hw*profile.shoulderWidthRatio,sy=profile.length*(profile.shoulderPosition-.5);
 for(const [x,y] of [[-hw,-hl],[hw,-hl],[-sx,sy],[sx,sy],[0,hl]])if(Math.min(...points.map(p=>Math.hypot(p.x-x,-p.z-y)))>profile.bevel*2)throw Error(piece.id+': pentagonal footprint does not match profile');
 const rear=Math.max(...points.filter(p=>p.z>profile.length*.4).map(p=>p.y)),tip=Math.max(...points.filter(p=>p.z<-profile.length*.4).map(p=>p.y));
 if(Math.abs(rear-profile.baseThickness)>.002||Math.abs(tip-profile.tipThickness)>.002)throw Error(piece.id+': endpoint thickness mismatch');
 if(rear-tip<.025)throw Error(piece.id+': taper reversed or absent '+JSON.stringify({rear,tip}));
 const index=wood.geometry.index,indices=index?Array.from(index.array):Array.from({length:vertices.count},(_,j)=>j);
 let flatBottom=false;for(let j=0;j<indices.length;j+=3)if(indices.slice(j,j+3).every(k=>Math.abs(points[k].y)<1e-6))flatBottom=true;
 if(!flatBottom)throw Error(piece.id+': no flat bottom triangle');
 const inkVertices=inkMesh.geometry.attributes.position;
 for(let j=0;j<inkVertices.count;j++){
   const p=new THREE.Vector3().fromBufferAttribute(inkVertices,j).applyMatrix4(inkMesh.matrixWorld);
   const top=profile.baseThickness+(-p.z/profile.length+.5)*(profile.tipThickness-profile.baseThickness);
   if(Math.abs(p.y-top-manifest.inkOffset)>1e-6)throw Error(piece.id+': ink does not conform to tapered top');
 }
 const signature=JSON.stringify(points.map(p=>p.toArray().map(v=>Math.round(v*1e6))).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
 if(profileMeshes.has(piece.shapeProfile)&&profileMeshes.get(piece.shapeProfile)!==signature)throw Error(piece.id+': promotion geometry mismatch');
 profileMeshes.set(piece.shapeProfile,signature);
 const canvas=document.createElement('canvas'),image=ink.map.image;canvas.width=image.width;canvas.height=image.height;
 const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
 const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
 let transparent=0,opaque=0;for(let j=3;j<rgba.length;j+=4){if(rgba[j]===0)transparent++;if(rgba[j]===255)opaque++;}
 if(!transparent||!opaque)throw Error(piece.id+': invalid atlas alpha');
 const uv=piece.atlasUVBounds,loX=Math.floor(uv[0]*image.width),hiX=Math.ceil(uv[2]*image.width),loY=Math.floor((1-uv[3])*image.height),hiY=Math.ceil((1-uv[1])*image.height);
 const expected=expectedPieces.find(p=>p.id===piece.id);
 if(JSON.stringify(piece.atlasUVBounds)!==JSON.stringify(expected.atlasUVBounds)||piece.glyph!==expected.glyph)throw Error(piece.id+': glyph source changed');
 const promoted=promotedIds.has(piece.id),role=promoted?'promoted':'normal';
 if(manifest.inkRoles[piece.id]!==role||JSON.stringify(manifest.inkPalette)!==JSON.stringify(palette))throw Error(piece.id+': incorrect palette metadata');
 if(rgba.length!==authoredPixels.length||rgba.some((v,j)=>j%4===3&&v!==authoredPixels[j]))throw Error(piece.id+': authored alpha changed');
 if(!promoted&&(rgba.some((v,j)=>v!==authoredPixels[j])||ink.color.toArray().some(v=>Math.abs(v-1)>1e-6)))throw Error(piece.id+': normal atlas/material changed');
 const expectedColor=shu.toArray();
 if(promoted){
   for(let j=0;j<rgba.length;j+=4)if(rgba[j+3]>0){
     const effective=new THREE.Color().setRGB(rgba[j]/255,rgba[j+1]/255,rgba[j+2]/255,THREE.SRGBColorSpace).multiply(ink.color);
     if(effective.toArray().some((v,k)=>Math.abs(v-expectedColor[k])>1e-5))throw Error(piece.id+': effective GLB ink is not shu');
   }
 }

 const uvAttribute=inkMesh.geometry.attributes.uv,actualUV=[Infinity,Infinity,-Infinity,-Infinity];
 const inkPoints=[];
 for(let j=0;j<inkVertices.count;j++){
   const p=new THREE.Vector3().fromBufferAttribute(inkVertices,j).applyMatrix4(inkMesh.matrixWorld);inkPoints.push([p.x,-p.z]);
   actualUV[0]=Math.min(actualUV[0],uvAttribute.getX(j));actualUV[1]=Math.min(actualUV[1],uvAttribute.getY(j));actualUV[2]=Math.max(actualUV[2],uvAttribute.getX(j));actualUV[3]=Math.max(actualUV[3],uvAttribute.getY(j));
 }
 const gltfUV=[expected.atlasUVBounds[0],1-expected.atlasUVBounds[3],expected.atlasUVBounds[2],1-expected.atlasUVBounds[1]];
 if(actualUV.some((v,j)=>Math.abs(v-gltfUV[j])>1e-7))throw Error(piece.id+': mesh UV changed');
 const plane=[Math.min(...inkPoints.map(p=>p[0])),Math.min(...inkPoints.map(p=>p[1])),Math.max(...inkPoints.map(p=>p[0])),Math.max(...inkPoints.map(p=>p[1]))];
 const mapPixel=(x,y)=>[plane[0]+(x/image.width-uv[0])/(uv[2]-uv[0])*(plane[2]-plane[0]),plane[1]+(1-y/image.height-uv[1])/(uv[3]-uv[1])*(plane[3]-plane[1])];
 const outline=[[-hw,-hl],[hw,-hl],[sx,sy],[0,hl],[-sx,sy]];
 const clearances=Array(5).fill(Infinity),inkBounds=[Infinity,Infinity,-Infinity,-Infinity];
 let localInk=0;
 for(let y=loY;y<hiY;y++)for(let x=loX;x<hiX;x++)if(rgba[(y*image.width+x)*4+3]>0){
  localInk++;
  for(const [px,py] of [[x,y],[x+1,y],[x,y+1],[x+1,y+1]]){
   const [wx,wy]=mapPixel(px,py);inkBounds[0]=Math.min(inkBounds[0],wx);inkBounds[1]=Math.min(inkBounds[1],wy);inkBounds[2]=Math.max(inkBounds[2],wx);inkBounds[3]=Math.max(inkBounds[3],wy);
   for(let e=0;e<5;e++){const a=outline[e],b=outline[(e+1)%5],dx=b[0]-a[0],dy=b[1]-a[1];clearances[e]=Math.min(clearances[e],(dx*(wy-a[1])-dy*(wx-a[0]))/Math.hypot(dx,dy));}
  }
 }
 if(localInk<10||Math.min(...clearances)<profile.bevel*2)throw Error(piece.id+': glyph clips pentagon or bevel');
 const inkWidth=inkBounds[2]-inkBounds[0],inkHeight=inkBounds[3]-inkBounds[1],layout=expected.inkLayout;
 const widthFraction=inkWidth/profile.width,heightFraction=inkHeight/profile.length;
 if(widthFraction>layout.maxWidth+1e-6||heightFraction>layout.maxHeight+1e-6||Math.min(Math.abs(widthFraction-layout.maxWidth),Math.abs(heightFraction-layout.maxHeight))>1e-6||Math.max(inkWidth,inkHeight)<.48)throw Error(piece.id+': incorrect physical ink fit');
 if(Math.abs((inkBounds[1]+inkBounds[3])/2-profile.length*layout.centerY)>1e-6||Math.abs((inkBounds[0]+inkBounds[2])/2)>1e-6)throw Error(piece.id+': incorrect optical ink center');
 const pixelAspect=(plane[2]-plane[0])/((uv[2]-uv[0])*image.width)/((plane[3]-plane[1])/((uv[3]-uv[1])*image.height));
 if(Math.abs(pixelAspect-1)>1e-6)throw Error(piece.id+': distorted source brush aspect');
 const fit=manifest.letteringFits[piece.id];
 if(Math.abs(inkWidth-fit.inkWidth)>1e-6||Math.abs(inkHeight-fit.inkHeight)>1e-6||clearances.some((v,j)=>Math.abs(v-fit.edgeClearances[j])>1e-6))throw Error(piece.id+': manifest fit disagrees with decoded GLB');
 reports.push({id:piece.id,inkRole:role,linearMaterialColor:ink.color.toArray(),effectiveShuHex:promoted?palette.promoted.srgbHex:null,authoredAlphaUnchanged:true,meshes:meshes.length,materials:materials.length,textures:textures.size,alphaMode:'BLEND',transparentPixels:transparent,opaquePixels:opaque,glyphPixels:localInk,lettering:{inkWidth,inkHeight,widthFraction,heightFraction,centerY:(inkBounds[1]+inkBounds[3])/2,edgeClearances:clearances,minimumClearance:Math.min(...clearances),sourceAspectPreserved:true,authoredSourceUnchanged:true},shapeProfile:piece.shapeProfile,dimensions:woodSize.toArray(),min:woodBox.min.toArray(),max:woodBox.max.toArray(),baseHeight:rear,tipHeight:tip,flatBottom,inkOffset:manifest.inkOffset});
 gltf.scene.position.set((i%5-2)*1.27,0,(Math.floor(i/5)-1)*1.28);scene.add(gltf.scene);models.push(gltf.scene);
 const label=document.createElement('div');label.textContent=piece.id+' · '+piece.glyph;document.querySelector('#labels').append(label);
}
renderer.render(scene,camera);
window.renderSide=()=>{document.querySelector('h1').textContent='King / Pawn side profiles · thin tip left, thick base right';document.querySelector('#labels').style.display='none';models.forEach((m,i)=>{m.visible=i===0||i===8;if(m.visible)m.position.set(0,0,i===0?-.65:.65);});camera.left=-1.5;camera.right=1.5;camera.top=.9;camera.bottom=-.9;camera.position.set(-6,.5,0);camera.lookAt(0,.1,0);camera.updateProjectionMatrix();renderer.render(scene,camera);};
window.result={ok:true,loader:'Three.js GLTFLoader',pieces:reports,renderer:renderer.info.render};
}catch(error){window.result={ok:false,error:String(error),stack:error.stack};}
</script>`;

const server = http.createServer(async (request, response) => {
  try {
    let filename;
    if (request.url === '/') {
      response.setHeader('content-type', 'text/html');
      response.end(html);
      return;
    }
    if (request.url === '/authored-atlas.png') filename=path.join(source,'glyph-atlas.png');
    else if (request.url.startsWith('/vendor/')) filename = path.join(vendor, request.url.slice(8));
    else if (request.url.startsWith('/models/')) filename = path.join(root, 'public/models/pieces/ichiji', request.url.slice(8));
    else throw new Error('Unknown route');
    const type = filename.endsWith('.js') ? 'text/javascript' : filename.endsWith('.glb') ? 'model/gltf-binary' : 'application/octet-stream';
    response.setHeader('content-type', type);
    response.end(await fs.readFile(filename));
  } catch (error) { response.writeHead(404); response.end(String(error)); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const executablePath = process.env.CHROMIUM_PATH;
const browser = await chromium.launch({headless: true, ...(executablePath ? {executablePath} : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1030 } });
  const errors=[];page.on('pageerror', error=>errors.push(String(error)));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(()=>window.result, undefined, {timeout:120000});
  const result=await page.evaluate(()=>window.result);
  result.browserErrors=errors;
  await fs.writeFile(path.join(source,'verification.json'),JSON.stringify(result,null,2)+'\n');
  await page.screenshot({path:path.join(source,'browser-contact-sheet.png')});
  if(!result.ok||errors.length)throw Error(JSON.stringify(result));
  await page.evaluate(()=>window.renderSide());
  await page.screenshot({path:path.join(source,'browser-side-profile.png')});
  console.log(JSON.stringify({ok:true,pieces:result.pieces.length,screenshot:path.join(source,'browser-contact-sheet.png')}));
} finally { await browser.close(); server.close(); }
