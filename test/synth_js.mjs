import fs from 'fs'; import path from 'path';
import { PNG } from 'pngjs'; import jpeg from 'jpeg-js';
const root=process.cwd(), out=process.argv[2]||'out/synth-js', NV=+(process.argv[3]||24);
fs.mkdirSync(out,{recursive:true});
const board=JSON.parse(fs.readFileSync('docs/board.json'));
const sheet=PNG.sync.read(fs.readFileSync('docs/board_a4.png'));
const W=1280,H=960,F=1050;
const sub=(a,b)=>a.map((x,i)=>x-b[i]), dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>{const l=Math.hypot(...a);return a.map(x=>x/l)};
function lookat(C,T){const fwd=norm(sub(T,C));let right=norm(cross(fwd,[0,0,1]));const down=cross(fwd,right);const R=[right,down,fwd];const t=R.map(r=>-dot(r,C));return{R,t}}
const proj=(R,t,p)=>{const q=R.map((r,i)=>dot(r,p)+t[i]);return [W/2+F*q[0]/q[2],H/2+F*q[1]/q[2],q[2]]};
function fillPoly(img,mask,pts,col){
 const minY=Math.max(0,Math.floor(Math.min(...pts.map(p=>p[1])))),maxY=Math.min(H-1,Math.ceil(Math.max(...pts.map(p=>p[1]))));
 for(let y=minY;y<=maxY;y++){const xs=[];for(let i=0;i<pts.length;i++){const a=pts[i],b=pts[(i+1)%pts.length];if((a[1]<=y&&b[1]>y)||(b[1]<=y&&a[1]>y))xs.push(a[0]+(y-a[1])/(b[1]-a[1])*(b[0]-a[0]));}
 xs.sort((a,b)=>a-b);for(let k=0;k+1<xs.length;k+=2){const x0=Math.max(0,Math.round(xs[k])),x1=Math.min(W-1,Math.round(xs[k+1]));for(let x=x0;x<=x1;x++){const o=(y*W+x)*4;img[o]=col[0];img[o+1]=col[1];img[o+2]=col[2];img[o+3]=255;if(mask)mask[y*W+x]=255;}}}}
function boxFaces(cx,cy,cz,sx,sy,sz,base){
 const x=[cx-sx/2,cx+sx/2],y=[cy-sy/2,cy+sy/2],z=[cz,cz+sz];
 const v=[];for(const zz of z)for(const yy of y)for(const xx of x)v.push([xx,yy,zz]);
 // v: z0: (x0y0,x1y0,x0y1,x1y1), z1 same
 const F=[[4,5,7,6,1.0],[0,1,5,4,.62],[2,6,7,3,.78],[0,4,6,2,.5],[1,3,7,5,.88]];
 return F.map(([a,b,c,d,s])=>({pts:[v[a],v[b],v[c],v[d]],col:base.map(q=>Math.round(q*s))}));
}
const frames=[];
for(let i=0;i<NV;i++){
 const az=i*2*Math.PI/NV, el=[30,48,62][i%3]*Math.PI/180, dist=320;
 const T=[0,0,14], C=[T[0]+dist*Math.cos(el)*Math.cos(az),T[1]+dist*Math.cos(el)*Math.sin(az),T[2]+dist*Math.sin(el)];
 const {R,t}=lookat(C,T);
 const img=new Uint8Array(W*H*4);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const dc=[(x-W/2)/F,(y-H/2)/F,1];
   // world dir = R^T dc
   const d=[R[0][0]*dc[0]+R[1][0]*dc[1]+R[2][0]*dc[2],R[0][1]*dc[0]+R[1][1]*dc[1]+R[2][1]*dc[2],R[0][2]*dc[0]+R[1][2]*dc[1]+R[2][2]*dc[2]];
   let col=[150,108,70];
   if(d[2]<-1e-6){const s=-C[2]/d[2],px=C[0]+d[0]*s,py=C[1]+d[1]*s;
     const u=px+board.originUV[0],v=-py+board.originUV[1];
     if(u>=0&&u<210&&v>=0&&v<297){const sx=Math.min(sheet.width-1,Math.floor(u*board.pxPerMm)),sy=Math.min(sheet.height-1,Math.floor(v*board.pxPerMm));const so=(sy*sheet.width+sx)*4;const g=18+sheet.data[so]/255*227;col=[g,g*.985,g*.95];}
   }
   const o=(y*W+x)*4;img[o]=col[0];img[o+1]=col[1];img[o+2]=col[2];img[o+3]=255;
 }
 const mask=new Uint8Array(W*H);
 let faces=[...boxFaces(0,0,0,72,38,24,[205,70,45]),...boxFaces(-4,0,24,38,34,18,[60,120,205])];
 faces=faces.map(f=>{const pts=f.pts.map(p=>proj(R,t,p));return{pts,col:f.col,depth:pts.reduce((s,p)=>s+p[2],0)/4}}).sort((a,b)=>b.depth-a.depth);
 for(const f of faces)fillPoly(img,mask,f.pts,f.col);
 const name=`f${String(i).padStart(3,'0')}.jpg`;
 fs.writeFileSync(path.join(out,name),jpeg.encode({data:img,width:W,height:H},88).data);
 fs.writeFileSync(path.join(out,`m${String(i).padStart(3,'0')}.pgm`),Buffer.concat([Buffer.from(`P5 ${W} ${H} 255\n`),Buffer.from(mask)]));
 frames.push({file:name,R:R.flat(),t,C});
 console.log(i+1,'/',NV);
}
fs.writeFileSync(path.join(out,'truth.json'),JSON.stringify({W,H,f:F,frames}));
console.log('kész',out);
