import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const source = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(source, '../../../..');
const vendor = path.join(root, 'node_modules');
const manifest = JSON.parse(await fs.readFile(path.join(root, 'public/models/pieces/ichiji/manifest.json')));
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#39302a;color:#f6ead9;font:20px sans-serif}h1{font-size:24px;margin:20px}#labels{position:absolute;inset:0;display:grid;grid-template-columns:repeat(5,1fr);grid-template-rows:repeat(3,1fr);pointer-events:none}#labels div{display:flex;align-items:end;justify-content:center;padding-bottom:0px}canvas{display:block}</style><h1>Seifu one-character GLBs · source-photo ink</h1><div style="position:relative"><canvas></canvas><div id="labels"></div></div>
<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
const manifest=${JSON.stringify(manifest)};
try {
const renderer=new THREE.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
renderer.setSize(1600,960);renderer.setPixelRatio(1);renderer.setClearColor(0x39302a);
renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
const scene=new THREE.Scene();scene.add(new THREE.HemisphereLight(0xffffff,0x806044,3));
const light=new THREE.DirectionalLight(0xffeed7,3);light.position.set(-3,8,5);scene.add(light);
const camera=new THREE.OrthographicCamera(-3.3,3.3,1.98,-1.98,.1,100);camera.position.set(0,10,4.66);camera.lookAt(0,0,0);
const loader=new GLTFLoader(), reports=[];
for(let i=0;i<manifest.pieces.length;i++){
 const piece=manifest.pieces[i],gltf=await loader.loadAsync('/models/'+piece.exportFile);
 const box=new THREE.Box3().setFromObject(gltf.scene),size=box.getSize(new THREE.Vector3());
 const meshes=[],materials=[],textures=new Set();
 gltf.scene.traverse(o=>{if(o.isMesh){meshes.push(o);for(const m of Array.isArray(o.material)?o.material:[o.material]){materials.push(m);if(m.map)textures.add(m.map);}}});
 const ink=materials.find(m=>m.map&&m.transparent);
 if(meshes.length!==2||!ink||textures.size<1)throw Error(piece.id+': missing native textured alpha ink');
 if(Math.abs(size.x-.64)>.02||Math.abs(size.z-.85)>.02||Math.abs(box.min.y)>.001||size.y<.12||size.y>.2)throw Error(piece.id+': invalid geometry '+JSON.stringify({size,min:box.min}));
 const canvas=document.createElement('canvas'),image=ink.map.image;canvas.width=image.width;canvas.height=image.height;
 const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
 const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
 let transparent=0,opaque=0;for(let j=3;j<rgba.length;j+=4){if(rgba[j]===0)transparent++;if(rgba[j]===255)opaque++;}
 if(!transparent||!opaque)throw Error(piece.id+': invalid atlas alpha');
 const uv=piece.atlasUVBounds,loX=Math.floor(uv[0]*image.width),hiX=Math.ceil(uv[2]*image.width),loY=Math.floor((1-uv[3])*image.height),hiY=Math.ceil((1-uv[1])*image.height);
 let localInk=0;for(let y=loY;y<hiY;y++)for(let x=loX;x<hiX;x++)if(rgba[(y*image.width+x)*4+3]>128)localInk++;
 if(localInk<10)throw Error(piece.id+': glyph UVs have no ink');
 reports.push({id:piece.id,meshes:meshes.length,materials:materials.length,textures:textures.size,alphaMode:'BLEND',transparentPixels:transparent,opaquePixels:opaque,glyphPixels:localInk,dimensions:size.toArray(),min:box.min.toArray(),max:box.max.toArray()});
 gltf.scene.position.set((i%5-2)*1.27,0,(Math.floor(i/5)-1)*1.28);scene.add(gltf.scene);
 const label=document.createElement('div');label.textContent=piece.id+' · '+piece.glyph;document.querySelector('#labels').append(label);
}
renderer.render(scene,camera);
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
    if (request.url.startsWith('/vendor/')) filename = path.join(vendor, request.url.slice(8));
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
  console.log(JSON.stringify({ok:true,pieces:result.pieces.length,screenshot:path.join(source,'browser-contact-sheet.png')}));
} finally { await browser.close(); server.close(); }
