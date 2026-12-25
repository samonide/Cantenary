/* GLSL for the winter-photograph renderer. */
export const BUILT = /* glsl */ `uniform float uFront;
float h1(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
bool built(vec3 p){
  float cap=(uFront-max(-p.z,0.0))*1.05;
  float course=floor(p.y/1.2)*1.2;
  vec2 cell=floor(vec2(p.x+p.z, p.x-p.z)/3.4);
  return course < cap+h1(cell)*2.6-1.3;
}`;

export const QUAD_VERT = /* glsl */ `out vec2 vU; void main(){ vU=uv; gl_Position=vec4(position.xy,0.,1.); }`;

export const GBUFFER_VERT = /* glsl */ `out vec3 vW; out vec3 vN; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=mat3(modelMatrix)*normal; gl_Position=projectionMatrix*viewMatrix*w; }`;

// Normal in rgb, surface kind in alpha. Only the fixed cathedral (kind 1) is cut at the build front.
export const GBUFFER_FRAG = /* glsl */ `in vec3 vW; in vec3 vN; uniform float uKind; ${BUILT}
void main(){ if(uKind>.95 && !built(vW-vN*.02)) discard;
  vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n;
  gl_FragColor=vec4(n*.5+.5, gl_FrontFacing||uKind<.9 ? uKind : .75); }`;

export const LIGHT_FRAG = /* glsl */ `
  in vec2 vU; uniform sampler2D tG,tD,tS,tF; uniform mat4 inv,vp,svp; uniform vec3 cam,sun,lamp; uniform float uAfar,uT,uFront,uSunI,uAmb,uSky,uLanI,uSnow,uNight; uniform vec3 uMan;
    float h1(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
  float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(h1(i),h1(i+vec2(1,0)),f.x), mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x), f.y); }
  float fbm(vec2 p){ return .5*noise(p)+.3*noise(p*2.7)+.2*noise(p*7.1); }
  vec3 world(vec2 u,float d){ vec4 p=inv*vec4(u*2.-1.,d*2.-1.,1.); return p.xyz/p.w; }
  float shade(vec3 p){ vec4 q=svp*vec4(p,1.); vec3 c=q.xyz/q.w*.5+.5;
    if(any(lessThan(c,vec3(0)))||any(greaterThan(c,vec3(1)))) return 1.;
    return step(c.z-.00018, texture(tS,c.xy).r); }
  float soft(vec3 p){ vec3 a=normalize(cross(sun,vec3(0,1,0))), b=cross(a,sun); float s=0.;
    float r=h1(gl_FragCoord.xy)*6.283;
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
      float cl=fbm(s*1.3+uT*.004)*.6+fbm(s*3.7)*.4;
      c=mix(.56,.17,pow(clamp(rd.y,0.,1.),.55))+(cl-.5)*.3*smoothstep(0.,.2,rd.y);
      c*=uSky;
      c+=(pow(mu,900.)*2.2+pow(mu,24.)*.32+pow(mu,4.)*.1)*mix(1.,.3,uNight);
      vec2 st=vec2(atan(rd.x,rd.z),rd.y)*260.; 
      c+=step(.9972,h1(floor(st)))*smoothstep(.5,.1,length(fract(st)-.5))*uNight*step(0.,rd.y)*(.5+.5*h1(floor(st)+3.));
    } else {
      vec3 n=normalize(g.rgb*2.-1.);
      vec3 ap=abs(n);
      vec2 t= ap.y>.7? p.xz : vec2(dot(p.xz,normalize(vec2(-n.z,n.x)+1e-5)), p.y);
      float fw=dist*.0016;
      bool isGround=g.a>.4&&g.a<.6, isMan=g.a<.4, cut=g.a>.6&&g.a<.9;
      float row=floor(t.y/1.2);
      float blen=2.+1.4*h1(vec2(row,7.));
      float wear=(noise(t*3.3)-.5)*.07+(noise(t*11.)-.5)*.03;
      float bx=(t.x+h1(vec2(row,3.))*9.)/blen;
      float jy=abs(fract(t.y/1.2+.5)-.5)*1.2+wear, jx=abs(fract(bx+.5)-.5)*blen+wear;
      if(g.a<.95&&g.a>.9){ jy=9.; jx=9.; }
      float joint=(1.-smoothstep(.02,.05+fw,min(jy,jx)))*(1.-smoothstep(.08,.4,fw));
      vec3 tn=ap.y>.7? vec3(1,0,0) : normalize(vec3(-n.z,0,n.x)+1e-5);
      float sx_=fract(bx+.5)-.5, sy_=fract(t.y/1.2+.5)-.5;
      float near_=1.-smoothstep(.03,.14,fw);
      vec3 nb=n;
      if(!isGround&&!isMan){
        nb+=tn*(-sign(sx_))*(1.-smoothstep(.02,.13,jx))*.85*near_;
        nb+=(ap.y>.7?vec3(0,0,1):vec3(0,1,0))*(-sign(sy_))*(1.-smoothstep(.02,.11,jy))*.85*near_;
        nb+=(vec3(noise(t*5.),noise(t*5.+17.),noise(t*5.+41.))-.5)*.35*near_;
        nb=normalize(nb);
      }
      float alb=.5+(h1(vec2(floor(bx),row))-.5)*.2+(fbm(t*1.9)-.5)*.3+(noise(t*14.)-.5)*.12*(1.-smoothstep(.02,.1,fw));
      alb*=1.-joint*.68;
      if(!isGround&&!isMan){
        vec2 id=vec2(floor(bx),row); vec2 loc=vec2(fract(bx)*blen, fract(t.y/1.2)*1.2);
        float chip=smoothstep(.66,.8,noise(t*4.3+31.))*(1.-smoothstep(.04,.2,min(jy,jx)));
        alb*=1.-chip*.45*near_;
        if(h1(id+11.)>.95){ float cr=abs(noise(vec2(t.x*1.7,t.y*.8)+id)+.22*noise(t*7.)-.62); alb*=1.-(1.-smoothstep(.003,.014,cr))*.35*near_; }
        float moss=smoothstep(.58,.8,fbm(t*.45))*smoothstep(14.,1.,p.y);
        alb=mix(alb,.2+noise(t*19.)*.14,moss*.7);
        if(h1(id+5.)>.93&&g.a>.95){ vec2 m=loc-vec2(blen*.5,.6); float k=h1(id+2.);
          float d1= k<.33? abs(abs(m.x)+abs(m.y)-.16) : k<.66? min(max(abs(m.x),abs(m.y)-.19), max(abs(m.y),abs(m.x)-.13)) : min(max(abs(m.x-m.y*.55),abs(m.y)-.18), max(abs(m.x+m.y*.55),abs(m.y)-.18));
          alb*=1.-(1.-smoothstep(.012,.03,d1))*.55*near_; }
      }
      alb*=1.-.3*smoothstep(.45,.85,noise(vec2(t.x*.9,p.y*.07)))*(1.-ap.y);
      if(isGround){
        float inside=(1.-smoothstep(30.,44.,abs(p.x)+fbm(p.xz*.3)*6.))*(1.-smoothstep(6.,14.,p.z))*(1.-smoothstep(uFront-4.,uFront+22.,-p.z+fbm(p.xz*.25)*14.));
        vec2 q=vec2(p.x+floor(p.z/3.)*1.4,p.z);
        float j=min(abs(fract(q.x/3.+.5)-.5)*3., abs(fract(q.y/3.+.5)-.5)*3.);
        alb=.24+(fbm(p.xz*.8)-.5)*.16;
        alb*=1.-(1.-smoothstep(.02,.06+fw,j))*.45*inside*(1.-smoothstep(.1,.6,fw));
        float sn=smoothstep(.38,.72,fbm(p.xz*.11)+(1.-inside)*.34+(noise(p.xz*1.7)-.5)*.12)*uSnow;
        alb=mix(alb,.88,sn);
      }
      float cap=smoothstep(.55,.9,n.y)*(isMan?0.:1.);
      if(!isGround) alb=mix(alb,.9,cap*smoothstep(.2,.6,fbm(p.xz*.9)+(cut?.3:0.))*uSnow);
      if(isMan) alb= g.a<.08?1.: g.a<.18? .085+(noise(vec2(p.x+p.z,p.y)*38.)-.5)*.035 : g.a<.29? .2+(noise(vec2((p.x+p.z)*26.,p.y*3.))-.5)*.16 : .38+(noise(p.xy*45.)-.5)*.08;
      /* contact shadow */
      float occ=0.; float r0=h1(gl_FragCoord.xy+7.)*6.283;
      for(int i=0;i<8;i++){ float fi=float(i), an=r0+fi*2.4, ra=(fi+1.)/8.*2.6;
        vec3 tg=normalize(cross(n, abs(n.y)<.9?vec3(0,1,0):vec3(1,0,0))), bt=cross(n,tg);
        vec3 sp=p+n*.5+(tg*cos(an)+bt*sin(an))*ra;
        vec4 q=vp*vec4(sp,1.); vec2 su=q.xy/q.w*.5+.5;
        float sd=texture(tD,su).r; if(sd>=1.) continue;
        vec3 v=world(su,sd)-p; float l=length(v);
        occ+=max(dot(n,v/(l+1e-4))-.18,0.)*smoothstep(4.,1.,l); }
      float ao=clamp(1.-occ/8.*2.1,0.,1.);
      if(!isMan) ao*=1.-.55*smoothstep(.55,.05,length((p-uMan)*vec3(1.,2.5,1.)));
      float lit=max(dot(nb,sun),0.)*soft(p+n*.12+sun*.1);
      vec3 toL=lamp-p; float ld=length(toL);
      float lan=(max(dot(n,toL/ld),0.)*.8+.2)*2.6/(1.+ld*ld*.16)*smoothstep(30.,8.,ld);
      float amb=(.17+.13*nb.y+.17*max(dot(nb,normalize(vec3(-sun.x,.3,-sun.z))),0.))*ao;
      lan*=uLanI;
      c=alb*(amb*uAmb+lit*uSunI+lan);
      if(isMan) c+=pow(1.-max(dot(n,-rd),0.),3.)*(.05+lan*.12);
      if(g.a<.08) c=2.4;
    }
    vec2 f=texture(tF,vU).rg; c=c*f.g+f.r*mix(.86,.3,uNight);
    /* lantern halo */
    float tl=clamp(dot(lamp-cam,rd),0.,dist); float off=length(cam+rd*tl-lamp);
    c+=.09*uLanI/(.12+off*off)*smoothstep(3.,0.,off)*step(length(lamp-cam),dist+.6);
    gl_FragColor=vec4(vec3(c),1.);
  }`;

export const HAZE_FRAG = /* glsl */ `
  in vec2 vU; uniform sampler2D tD,tS; uniform mat4 inv,svp; uniform vec3 cam,sun; uniform float uAfar,uT;
  float h1(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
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
    float phase=.32+1.9*pow(mu,6.)+.5*mu*mu;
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
    vec2 u=vU+(vec2(h(vec2(frame,1.)),h(vec2(frame,2.)))-.5)*px*0.;
    float edge=smoothstep(.22,.72,length((vU-.5)*vec2(1.,.9)));
    float c=textureLod(tH,u,0.).r;
    float near4=.25*(textureLod(tH,u+vec2(px.x,0.),0.).r+textureLod(tH,u-vec2(px.x,0.),0.).r+textureLod(tH,u+vec2(0.,px.y),0.).r+textureLod(tH,u-vec2(0.,px.y),0.).r);
    c+=clamp(c-near4,-.12,.12)*.65;
    c+=clamp(c-blur(u,3.5),-.2,.2)*.22;
    float b=blur(u,3.)*.5+blur(u,4.5)*.3+blur(u,6.)*.2;
    c+=max(b-.55,0.)*.3;
    c=max(c-.02,0.)*1.14;
    c=c*(2.45*c+.05)/(c*(2.3*c+.62)+.13);
    c*=1.-.45*edge*edge;
    c*=.975+.025*sin(uT*7.3)*sin(uT*3.1);
    c=clamp(c,0.,1.);
    vec3 lo=vec3(.072,.054,.042), mid=vec3(.47,.385,.29), hi=vec3(.955,.9,.775);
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

