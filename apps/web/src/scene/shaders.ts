/* GLSL for the renderer. */
import { ORDER_GLSL } from "./build-front.js";

export const QUAD_VERT = /* glsl */ `out vec2 vU; void main(){ vU=uv; gl_Position=vec4(position.xy,0.,1.); }`;

export const GBUFFER_VERT = /* glsl */ `out vec3 vW; out vec3 vN; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=mat3(modelMatrix)*normal; gl_Position=projectionMatrix*viewMatrix*w; }`;

// Normal in rgb, surface kind in alpha.
export const GBUFFER_FRAG = /* glsl */ `in vec3 vW; in vec3 vN; uniform float uKind;
void main(){ vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n; gl_FragColor=vec4(n*.5+.5,uKind); }`;

/**
 * The cathedral, cut where building has got to. The model is the closed finished shape, so where
 * its near face is not built yet we see the inside of a far one: walk back along the view from
 * there to where built stone begins, and draw that as the open top of the wall.
 */
export const WALL_VERT = /* glsl */ `in vec4 aPlan; in vec3 aTurn; in vec2 aRise; out vec3 vW; out vec3 vN; flat out vec4 vPlan; flat out vec3 vTurn; flat out vec2 vRise;
void main(){ vW=position; vN=normal; vPlan=aPlan; vTurn=aTurn; vRise=aRise; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`;

export const WALL_FRAG = /* glsl */ `in vec3 vW; in vec3 vN; flat in vec4 vPlan; flat in vec3 vTurn; flat in vec2 vRise; uniform float uKind,uFront; uniform mat4 projectionMatrix;
${ORDER_GLSL}
vec2 local(vec2 d){ return vec2(d.x*vTurn.x-d.y*vTurn.y, d.x*vTurn.y+d.y*vTurn.x); }
/* how far along v the piece's own bounds go on */
float leaves(vec3 p, vec3 v){ vec2 h=vPlan.zw+.02, o=local(p.xz-vPlan.xy)/h, d=local(v.xz)/h;
  float cap=((v.y>0.?vRise.y:vRise.x)-p.y)/v.y;
  if(vTurn.z>.5){ float a=dot(d,d)+1e-6, b=dot(o,d), c=dot(o,o)-1.; return min(cap,(-b+sqrt(max(b*b-a*c,0.)))/a); }
  vec2 t=(sign(d)-o)/(d+sign(d)*1e-5+1e-6); return min(cap,min(t.x,t.y)); }
void main(){
  vec3 n=normalize(vN);
#ifdef NEAR_FACES
  if(!built(vW-n*.02,uFront)) discard;
#else
  {
      /* the crossing nearest the eye, unless stone reaches the near face: then that face shows */
      vec3 v=isOrthographic? vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]) : normalize(cameraPosition-vW);
      v+=vec3(lessThan(abs(v),vec3(1e-5)))*2e-5;
      float far=leaves(vW,v), t=.003, cut=-1.;
      if(built(vW+v*(far-.004),uFront)) discard;
      bool solid=false;
      /* from one block boundary to the next */
      for(int i=0;i<72;i++){
        vec3 s=vW+v*(t+.0005), bed=course(s.y+.0001);
        vec2 cell=floor(s.xz/CELL+SHIFT), edge=((cell+step(0.,v.xz)-SHIFT)*CELL-vW.xz)/v.xz;
        float up=(bed.y+(v.y>0.?bed.z:0.)-vW.y)/v.y, next=max(min(min(edge.x,edge.y),up),t+.001);
        bool now=built(vW+v*(t+min(next,far))*.5,uFront);
        if(solid&&!now) cut=t;
        if(!solid&&now) cut=-1.;
        solid=now;
        if(next>=far) break;
        t=next;
        if(solid) n= up<=edge.x&&up<=edge.y? vec3(0,sign(v.y),0) : edge.x<edge.y? vec3(sign(v.x),0,0) : vec3(0,0,sign(v.z));
      }
      if(solid||cut<0.) discard;
      vec3 p=vW+v*cut;
      vec4 c=projectionMatrix*viewMatrix*vec4(p,1.); gl_FragDepth=c.z/c.w*.5+.5;
  }
#endif
  gl_FragColor=vec4(n*.5+.5,uKind); }`;

export const LIGHT_FRAG = /* glsl */ `
  in vec2 vU; uniform sampler2D tG,tD,tS,tF; uniform mat4 inv,vp,svp; uniform vec3 cam,sun,lamp; uniform float uAfar,uT,uFront,uSunI,uAmb,uSky,uLanI,uSnow,uNight; uniform vec3 uMan,uLoad; uniform vec2 uSeed; uniform vec2 uTrail; uniform vec3 uWay[18]; uniform float uReach;
  ${ORDER_GLSL}
  float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(h1(i),h1(i+vec2(1,0)),f.x), mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x), f.y); }
  float fbm(vec2 p){ return .5*noise(p)+.3*noise(p*2.7)+.2*noise(p*7.1); }
  vec3 world(vec2 u,float d){ vec4 p=inv*vec4(u*2.-1.,d*2.-1.,1.); return p.xyz/p.w; }
  float shade(vec3 p){ vec4 q=svp*vec4(p,1.); vec3 c=q.xyz/q.w*.5+.5;
    if(any(lessThan(c,vec3(0)))||any(greaterThan(c,vec3(1)))) return 1.;
    return step(c.z-.00018, texture(tS,c.xy).r); }
  float soft(vec3 p){ vec3 a=normalize(cross(sun,vec3(0,1,0))), b=cross(a,sun); float s=0.;
    float r=h1(gl_FragCoord.xy+uSeed)*6.283;
    for(int i=0;i<6;i++){ float fi=float(i), an=r+fi*2.4, ra=sqrt((fi+.5)/6.)*.12; s+=shade(p+(a*cos(an)+b*sin(an))*ra); }
    return s/6.; }
  void main(){
    vec4 g=texture(tG,vU); float d=texture(tD,vU).r; gl_FragDepth=d;
    vec3 p=world(vU,d); vec3 ray=p-cam; float dist=length(ray); vec3 rd=ray/dist;
    float mu=max(dot(rd,sun),0.);
    float c;
    if(d>=1.0){
      dist=1400.;
      vec2 s=rd.xz/(abs(rd.y)+.18);
      float cl=fbm(s*.8+fbm(s*1.7)*.7+uT*.004)*.62+fbm(s*vec2(2.6,4.4)+fbm(s*3.)*.5)*.38;
      c=mix(.58,.15,pow(clamp(rd.y,0.,1.),.5))+(cl-.47)*.42*smoothstep(0.,.25,rd.y);
      c*=uSky;
      c+=(pow(mu,900.)*2.2+pow(mu,24.)*.32+pow(mu,4.)*.1)*mix(1.,.3,uNight);
      vec2 st=vec2(atan(rd.x,rd.z),rd.y)*260.; 
      c+=step(.9972,h1(floor(st)))*smoothstep(.5,.1,length(fract(st)-.5))*uNight*step(0.,rd.y)*(.5+.5*h1(floor(st)+3.));
    } else {
      vec3 n=normalize(g.rgb*2.-1.);
      vec3 ap=abs(n);
      vec2 t= ap.y>.7? p.xz : vec2(dot(p.xz,normalize(vec2(-n.z,n.x)+1e-5)), p.y);
      float fw=dist*.0016;
      bool isGround=g.a>.4&&g.a<.6, isMan=g.a<.4, tree=g.a>.26&&g.a<.33, dressed=g.a>.95;
      vec3 co=course(t.y); float row=co.x, v=t.y-co.y;
      float blen=.75+.95*h1(vec2(row,7.));
      float bx=(t.x+h1(vec2(row,3.))*9.)/blen, u=fract(bx)*blen; vec2 id=vec2(floor(bx),row);
      float wear=(noise(t*7.)-.5)*.022+(noise(t*23.)-.5)*.01;
      float jx=min(u,blen-u)+wear, jy=min(v,co.z-v)+wear;
      if(!dressed){ jx=9.; jy=9.; id=vec2(0); }
      float near_=1.-smoothstep(.02,.1,fw), mid_=1.-smoothstep(.12,.5,fw);
      vec3 tn=ap.y>.7? vec3(1,0,0) : normalize(vec3(-n.z,0,n.x)+1e-5), up=ap.y>.7?vec3(0,0,1):vec3(0,1,0);
      vec3 nb=n; float alb=.45;
      if(!isGround&&!isMan){
        /* every block sits a little differently, its arrises worn round */
        nb+=(tn*(h1(id+1.)-.5)+up*(h1(id+2.)-.5))*.2*mid_*(dressed?1.:0.);
        nb+=tn*(u<blen*.5?-1.:1.)*(1.-smoothstep(.0,.06,jx))*.7*near_;
        nb+=up*(v<co.z*.5?-1.:1.)*(1.-smoothstep(.0,.05,jy))*.7*near_;
        nb+=(vec3(noise(t*9.),noise(t*9.+17.),noise(t*9.+41.))-.5)*.2*near_;
        nb+=(vec3(noise(t*31.),noise(t*31.+17.),noise(t*31.+41.))-.5)*.22*(1.-smoothstep(.006,.03,fw));
        if(!dressed&&g.a>.915){ float q=(t.x*.8+t.y*.6)*95.+noise(t*7.)*3.; nb+=up*sin(q)*.1*near_*smoothstep(.25,.6,noise(t*2.7+3.)); }
        nb=normalize(nb);
        float k=h1(id+4.);
        alb=.47+(h1(id)-.5)*.15*mid_+(k>.92?.08:k<.07?-.08:0.)*mid_;
        alb+=(fbm(t*2.3+id)-.5)*(dressed?.2:.09)+(noise(t*17.)-.5)*(dressed?.06:.03)*near_;
        float pit=smoothstep(.74,.9,noise(t*21.+5.)); alb*=1.-pit*(dressed?.2:.05)*near_;
        alb*=1.-(1.-smoothstep(.004,.014+fw,min(jx,jy)))*.46*mid_;
        /* centuries of rain: broad stains, runs down the face, damp at the foot, lichen */
        alb*=.74+.5*fbm(t*.21+9.);
        alb*=1.-.42*smoothstep(.5,.82,noise(vec2(t.x*1.15,p.y*.09)))*(1.-ap.y);
        alb*=1.-.4*smoothstep(3.2,0.,p.y+fbm(t)*1.6-.6);
        alb=mix(alb,.62,smoothstep(.62,.8,fbm(t*6.+60.))*smoothstep(.5,.7,noise(t*.8+3.))*.3*near_*(dressed?1.:0.));
      }
      if(isGround){
        float inside=(1.-smoothstep(30.,38.,abs(p.x)+fbm(p.xz*.3)*6.))*(1.-smoothstep(6.,14.,p.z))*(1.-smoothstep(uFront-20.,uFront+10.,-p.z+fbm(p.xz*.25)*14.));
        vec2 q=vec2(p.x+floor(p.z/1.6)*.7,p.z);
        float j=min(abs(fract(q.x/1.6+.5)-.5), abs(fract(q.y/1.6+.5)-.5))*1.6;
        vec2 slab=vec2(floor(q.x/1.6),floor(q.y/1.6));
        float soil=.17+(fbm(p.xz*1.3)-.5)*.16+(noise(p.xz*21.)-.5)*.08*near_;
        float flag=(.3+(h1(slab)-.5)*.1+(fbm(p.xz*2.)-.5)*.14)*(1.-(1.-smoothstep(.01,.03+fw,j))*.5*mid_);
        alb=mix(soil,flag,inside);
        float sn=smoothstep(.3,.5,fbm(p.xz*.13)+(1.-inside)*.3+.13+(noise(p.xz*2.1)-.5)*.12)*uSnow;
        /* wind-ribbed snow */
        vec2 w=vec2(dot(p.xz,vec2(.8,.6)),dot(p.xz,vec2(-.6,.8)));
        float e=.35, h0=fbm(w*vec2(.5,.13)); vec2 gr=vec2(fbm((w+vec2(e,0))*vec2(.5,.13))-h0, fbm((w+vec2(0,e))*vec2(.5,.13))-h0)/e;
        gr=vec2(.8*gr.x-.6*gr.y,.6*gr.x+.8*gr.y);
        nb=normalize(n-vec3(gr.x,0,gr.y)*1.1*sn*(1.-smoothstep(.05,.4,fw)));
        nb=normalize(nb+(vec3(noise(p.xz*26.),1.,noise(p.xz*26.+9.))-vec3(.5,1.,.5))*.2*near_);
        alb=mix(alb,.9,sn);
        /* tracks of the sledge, and the trodden snow between them */
        float across=9.;
        if(p.z>uTrail.x&&p.z<uTrail.y) across=abs(p.x-(1.6+1.2*sin(p.z*.047)));
        else if(abs(p.z-uWay[17].y)<8.5&&abs(p.x)<15.) for(int i=0;i<17;i++){
          vec2 a=uWay[i].xy, b=uWay[i+1].xy-a; float len=length(b), t=dot(p.xz-a,b)/(len*len);
          if(t<-.02||t>1.02||uWay[i].z+t*len>uReach) continue;
          across=min(across,length(p.xz-a-b*t)); }
        if(across<1.){
          float keep=(1.-smoothstep(.06,.3,fw))*(.3+.7*sn), r=abs(across-.44)+(noise(p.xz*5.)-.5)*.02;
          float rut=1.-smoothstep(.035,.075,r), bank=(1.-smoothstep(.06,.13,r))*(1.-rut);
          alb*=1.-rut*.42*keep+bank*.05*keep;
          alb*=1.-(1.-smoothstep(.1,.4,across))*(.06+.16*smoothstep(.35,.7,noise(p.xz*4.5)))*keep;
        }
        /* one line of footprints, going in */
        if(p.z>uTrail.x&&p.z<uTrail.y){
          float s=p.z/.74, side=mod(floor(s),2.)*2.-1.;
          float px=p.x-(1.6+1.2*sin(p.z*.047))-side*.14;
          vec2 f=vec2(px+(h1(vec2(floor(s),1.))-.5)*.06,(fract(s)-.5)*.74);
          float r=length(f/vec2(.085,.175));
          float keep=(1.-smoothstep(.05,.16,fw))*(.35+.65*sn);
          alb*=1.-(1.-smoothstep(.75,1.05,r))*.5*keep;
          nb=normalize(nb+vec3(f.x*5.,0,f.y*2.5)*(smoothstep(.5,.95,r)-smoothstep(1.,1.5,r))*keep);
          alb*=1.-.13*(1.-smoothstep(.1,.5,abs(px+side*.14)))*(1.-keep);
        }
      }
      if(!isGround&&!isMan) alb=mix(alb,.9,smoothstep(.55,.85,n.y)*smoothstep(.2,.5,fbm(p.xz*.9)+.16)*uSnow);
      if(isMan) alb= g.a<.08?1.: g.a<.18? .085+(noise(vec2(p.x+p.z,p.y)*38.)-.5)*.035 : tree? .11+(noise(p.xy*9.)-.5)*.05 : g.a<.29? .2+(noise(vec2((p.x+p.z)*26.,p.y*3.))-.5)*.16 : .38+(noise(p.xy*45.)-.5)*.08;
      if(tree) alb=mix(alb,.8,smoothstep(.2,.75,n.y)*smoothstep(.3,.6,noise(p.xz*1.3+p.y))*.8*uSnow);
      if(abs(g.a-.65)<.02) alb=.88+(noise(p.xz*19.+p.y*13.)-.5)*.1;
      /* contact shadow */
      float occ=0.; float r0=h1(gl_FragCoord.xy+uSeed+7.)*6.283;
      if(dist<160.) for(int i=0;i<6;i++){ float fi=float(i), an=r0+fi*2.4, ra=(fi+1.)/6.*2.6;
        vec3 tg=normalize(cross(n, abs(n.y)<.9?vec3(0,1,0):vec3(1,0,0))), bt=cross(n,tg);
        vec3 sp=p+n*.5+(tg*cos(an)+bt*sin(an))*ra;
        vec4 q=vp*vec4(sp,1.); vec2 su=q.xy/q.w*.5+.5;
        float sd=texture(tD,su).r; if(sd>=1.) continue;
        vec3 v=world(su,sd)-p; float l=length(v);
        occ+=max(dot(n,v/(l+1e-4))-.18,0.)*smoothstep(4.,1.,l); }
      float ao=clamp(1.-occ/6.*2.1,0.,1.);
      if(isGround) ao*=1.-.55*smoothstep(.55,.05,length((p-uMan)*vec3(1.,2.5,1.)));
      if(isGround){ vec2 q=p.xz-uLoad.xz; float sy=sin(uLoad.y), cy=cos(uLoad.y);
        vec2 o=abs(vec2(q.x*cy-q.y*sy,q.x*sy+q.y*cy))-vec2(.42,.6);
        ao*=1.-.6*smoothstep(.3,-.15,max(o.x,o.y)); }
      float lit=max(dot(nb,sun),0.); if(lit>.001) lit*=soft(p+n*.12+sun*.1);
      vec3 toL=lamp-p; float ld=length(toL);
      float lan=(max(dot(n,toL/ld),0.)*.8+.2)*1.9/(1.6+ld*ld*.17)*smoothstep(30.,8.,ld);
      float amb=(.17+.13*nb.y+.17*max(dot(nb,normalize(vec3(-sun.x,.3,-sun.z))),0.))*ao;
      lan*=uLanI;
      c=alb*(amb*uAmb+lit*uSunI+lan);
      if(isMan&&!tree) c+=pow(1.-max(dot(n,-rd),0.),3.)*(.05+lan*.12);
      if(isGround) c+=step(.9965,h1(floor(p.xz*42.)))*lit*uSnow*.9*(1.-smoothstep(.008,.03,fw));
      if(g.a<.08) c=2.4;
      /* the far country goes into the sky */
      float veil=1.-exp(-max(dist-140.,0.)*mix(.0030,.0017,uAfar));
      c=mix(c,(.5+pow(mu,5.)*.22)*uSky,veil);
    }
    vec2 f=texture(tF,vU).rg; c=c*f.g+f.r*mix(.86,.3,uNight);
    /* lantern halo */
    float tl=clamp(dot(lamp-cam,rd),0.,dist); float off=length(cam+rd*tl-lamp);
    c+=.09*uLanI/(.12+off*off)*smoothstep(3.,0.,off)*step(length(lamp-cam),dist+.6);
    gl_FragColor=vec4(vec3(c),1.);
  }`;

export const HAZE_FRAG = /* glsl */ `
  in vec2 vU; uniform sampler2D tD,tS; uniform mat4 inv,svp; uniform vec3 cam,sun; uniform float uAfar,uT;
  float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(h1(i),h1(i+vec2(1,0)),f.x), mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x), f.y); }
  float shade(vec3 p){ vec4 q=svp*vec4(p,1.); vec3 c=q.xyz/q.w*.5+.5;
    if(any(lessThan(c,vec3(0)))||any(greaterThan(c,vec3(1)))) return 1.;
    return step(c.z-.00018, texture(tS,c.xy).r); }
  void main(){
    float d=texture(tD,vU).r; vec4 w=inv*vec4(vU*2.-1.,d*2.-1.,1.);
    vec3 ray=w.xyz/w.w-cam; float dist=d>=1.?1400.:length(ray); vec3 rd=normalize(ray);
    float mu=max(dot(rd,sun),0.);
    float far=min(dist, mix(230.,620.,uAfar));
    const int N=32; float ds=far/float(N), T=1., ins=0.;
    float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    float phase=.3+2.6*pow(mu,6.)+.7*mu*mu;
    for(int i=0;i<N;i++){
      vec3 s=cam+rd*(float(i)+jit)*ds;
      float den=mix(.0026,.00058,uAfar)*exp(-max(s.y,0.)/mix(55.,38.,uAfar))*(.75+.5*noise(s.xz*.05+vec2(uT*.03,s.y*.06)));
      ins+=T*den*ds*(shade(s)*phase+.3);
      T*=exp(-den*ds);
    }
    gl_FragColor=vec4(ins,T,0.,1.);
  }`;

export const PRINT_FRAG = /* glsl */ `
  in vec2 vU; uniform sampler2D tH; uniform float uT; uniform vec2 px;
  float h(vec2 p){ p=fract(p*vec2(443.897,441.423)); p+=dot(p,p+19.19); return fract(p.x*p.y); }
  float blur(vec2 u,float l){ vec2 o=px*exp2(l)*.75;
    return .25*(textureLod(tH,u+o,l).r+textureLod(tH,u-o,l).r+textureLod(tH,u+vec2(o.x,-o.y),l).r+textureLod(tH,u+vec2(-o.x,o.y),l).r); }
  void main(){
    float frame=floor(uT*18.);
    vec2 u=vU;
    float edge=smoothstep(.22,.72,length((vU-.5)*vec2(1.,.9)));
    float c=textureLod(tH,u,0.).r;
    float near4=.25*(textureLod(tH,u+vec2(px.x,0.),0.).r+textureLod(tH,u-vec2(px.x,0.),0.).r+textureLod(tH,u+vec2(0.,px.y),0.).r+textureLod(tH,u-vec2(0.,px.y),0.).r);
    c+=clamp(c-near4,-.14,.14)*1.1;
    c+=clamp(c-blur(u,3.5),-.2,.2)*.22;
    float b=blur(u,3.)*.5+blur(u,4.5)*.3+blur(u,6.)*.2;
    c+=max(b-.55,0.)*.3;
    c=max(c-.02,0.)*1.14;
    c=c*(2.45*c+.05)/(c*(2.3*c+.62)+.13);
    c*=1.-.3*edge*edge;
    c*=.975+.025*sin(uT*7.3)*sin(uT*3.1);
    c=clamp(c,0.,1.);
    vec3 lo=vec3(.050,.043,.039), mid=vec3(.445,.392,.332), hi=vec3(.965,.936,.868);
    vec3 col= c<.5? mix(lo,mid,c*2.) : mix(mid,hi,c*2.-1.);
    float gr=h(gl_FragCoord.xy+fract(frame*.137)*311.)+h(gl_FragCoord.yx*1.7+frame)-1.;
    col+=gr*.03*(1.-abs(c-.45));
    col+=smoothstep(.9985,1.,h(floor(gl_FragCoord.xy/2.5)+frame*13.))*.25;
    gl_FragColor=vec4(col,1.);
  }`;

export const FALL_VERT = /* glsl */ `uniform float uT,uH,uSpeed,uSize; uniform vec3 uC; out float vA;
void main(){ vec3 box=vec3(60.,34.,60.); vec3 p=position*box;
  p.y-=uT*(.7+position.x*.6)*uSpeed; p.x+=sin(uT*.4+position.z*40.)*.8+uT*.25*uSpeed; p.z+=cos(uT*.3+position.x*40.)*.6;
  p=mod(p-uC+box*.5,box)-box*.5+uC;
  vec4 v=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*v;
  gl_PointSize=clamp(uH*uSize/-v.z,1.,9.); vA=smoothstep(.8,4.,-v.z)*exp(v.z/34.)*step(0.,p.y); }`;

export const FALL_FRAG = /* glsl */ `uniform float uTone,uAlpha; in float vA;
void main(){ float d=length(gl_PointCoord-.5); gl_FragColor=vec4(vec3(uTone),smoothstep(.5,.1,d)*vA*uAlpha); }`;



/**
 * Joins jittered frames into one steady, smooth picture at full resolution: finds where each
 * point was last frame, and keeps that unless the new frame says it can no longer be so.
 */
export const RESOLVE_FRAG = /* glsl */ `
  in vec2 vU; uniform sampler2D tNew,tOld,tD,tG; uniform mat4 inv,uWas; uniform vec2 uTexel,uJitter; uniform float uFresh;
  float squash(float c){ return c/(1.+c); }
  /* the mason, the sledge and its load: they move, and the past does not follow them */
  bool moves(float kind){ return kind>.01&&kind<.27||abs(kind-.36)<.02||abs(kind-.905)<.008; }
  void main(){
    /* take the one sample nearest this pixel, and trust it by how near it is */
    vec2 u=vU+uJitter, at=(floor(u/uTexel)+.5)*uTexel, miss=(at-u)/uTexel; float now=squash(texture(tNew,at).r);
    float trust=exp(-dot(miss,miss)*5.);
    float lo=now, hi=now, sum=now, sq=now*now, d=texture(tD,at).r, even=now*trust, share=trust; bool stirs=moves(texture(tG,at).a);
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ if(x==0&&y==0) continue;
      vec2 q=at+vec2(x,y)*uTexel; float c=squash(texture(tNew,q).r); lo=min(lo,c); hi=max(hi,c); sum+=c; sq+=c*c; vec2 o=miss+vec2(x,y); float near=exp(-dot(o,o)*1.6); even+=c*near; share+=near; stirs=stirs||moves(texture(tG,q).a); d=min(d,texture(tD,q).r); }
    float mean=sum/9., dev=sqrt(max(sq/9.-mean*mean,0.));
    vec4 w=inv*vec4(u*2.-1.,d*2.-1.,1.); vec4 b=uWas*vec4(w.xyz/w.w,1.); vec2 was=b.xy/b.w*.5+.5;
    float old=squash(texture(tOld,was).r);
    old=clamp(old,max(lo,mean-1.35*dev),min(hi,mean+1.35*dev));
    float moved=length((was-vU)/uTexel);
    float k=any(lessThan(was,vec2(0)))||any(greaterThan(was,vec2(1)))? 1. : max(uFresh,mix(.07,.16,clamp(moved*.25,0.,1.)));
    if(k<1.) k*=mix(trust*1.8,1.,clamp(moved*.2,0.,1.)*.6); else now=squash(texture(tNew,u).r);
    if(stirs){ now=even/share; k=max(k,.3); }
    float c=mix(old,now,k); gl_FragColor=vec4(vec3(c/max(1.-c,1e-3)),1.);
  }`;
