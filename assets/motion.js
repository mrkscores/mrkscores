(function(){
  "use strict";
  var reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var root=document.documentElement;

  try{
    if(!reduced&&sessionStorage.getItem("mrk-nav")){
      sessionStorage.removeItem("mrk-nav");
      root.classList.add("mrk-enter");
      setTimeout(function(){root.classList.remove("mrk-enter");},450);
    }
  }catch(e){}
  window.addEventListener("pageshow",function(e){
    document.querySelectorAll(".mrk-zoom").forEach(function(z){z.remove();});
    if(e.persisted&&!reduced){
      root.classList.add("mrk-back");
      setTimeout(function(){root.classList.remove("mrk-back");},380);
    }
  });

  if(reduced){root.classList.remove("reveal-js");window.__revealReady=true;return;}
  root.classList.add("reveal-js");

  /* Never reveal-tag overlays/panels/fixed layers: tagging the account panel
     overrode its translateY(-105%) hide transform and dropped it over the page. */
  var SEL=[".hero-copy>*",".kaiye-fig",".lang-demo","main section h2","main section .lede",
    ".rail>*",".rail-nav",".who-note",".wall-note",".about>img",".about>div>*",".stats>*",
    ".works>*",".tile",".vault",".live-card",".num-card",".kaiye-big",".big-cta",".step-card",
    ".steps-cta",".price-note",".faq details",".final>*","footer>*",
    ".wrap>.card",".card",".pack",".plan","article"].join(",");
  var SKIP="header,nav,.panel,.scrim,.mki-sheet,.mki-scrim,.mki-toast,.kaiye-sheet-backdrop,[hidden]";
  var io=null;
  function taggable(el){
    if(el.classList.contains("rv")||el.classList.contains("wstep"))return false;
    if(el.closest(SKIP))return false;
    try{if(getComputedStyle(el).position==="fixed")return false;}catch(e){}
    var p=el.parentElement;
    while(p&&p!==document.body){
      if(p.classList&&p.classList.contains("rv"))return false;
      p=p.parentElement;
    }
    return true;
  }
  function tag(scope){
    var els=[].slice.call((scope||document).querySelectorAll(SEL)).filter(taggable);
    els.forEach(function(el){el.classList.add("rv");if(io)io.observe(el);});
    return els;
  }

  /* Scroll-linked progress (Lusion-style): each card's opacity/translate/scale
     is a continuous function of its position in the viewport, driven by rAF.
     Slow or fast, up or down — always continuous, never a triggered pop. */
  var active=new Set(), rafId=0;
  function clamp(v){return v<0?0:v>1?1:v;}
  function ease(t){return t*t*(3-2*t);}
  function render(){
    rafId=0;
    var vh=window.innerHeight||1;
    active.forEach(function(el){
      var r=el.getBoundingClientRect();
      var pIn=clamp((vh*1.02-r.top)/(vh*0.58));
      var pOut=clamp(r.bottom/(vh*0.42));
      var p=Math.min(pIn,pOut), e=ease(p);
      var exiting=pOut<pIn;
      var y=(1-e)*(exiting?-44:64);
      el.style.opacity=(0.06+0.94*e).toFixed(3);
      el.style.transform="translate3d(0,"+y.toFixed(1)+"px,0) scale("+(0.935+0.065*e).toFixed(4)+")";
    });
  }
  function schedule(){if(!rafId)rafId=requestAnimationFrame(render);}
  window.addEventListener("scroll",schedule,{passive:true});
  window.addEventListener("resize",schedule,{passive:true});

  if("IntersectionObserver" in window){
    io=new IntersectionObserver(function(entries){
      entries.forEach(function(e){
        if(e.isIntersecting)active.add(e.target);else active.delete(e.target);
      });
      schedule();
    },{threshold:0,rootMargin:"45% 0px 45% 0px"});
    tag(document);
    schedule();
    if("MutationObserver" in window){
      var queued=false,pending=[];
      var mo=new MutationObserver(function(muts){
        muts.forEach(function(m){
          m.addedNodes.forEach(function(n){if(n.nodeType===1)pending.push(n);});
        });
        if(queued||!pending.length)return;
        queued=true;
        requestAnimationFrame(function(){
          queued=false;
          var nodes=pending;pending=[];
          nodes.forEach(function(n){
            if(!n.isConnected||n.closest(SKIP))return;
            if(n.matches&&n.matches(SEL)&&taggable(n)){n.classList.add("rv");io.observe(n);}
            tag(n);
          });
          schedule();
        });
      });
      mo.observe(document.body,{childList:true,subtree:true});
    }
    var secIO=new IntersectionObserver(function(entries){
      entries.forEach(function(e){
        e.target.classList.toggle("anim-paused",!e.isIntersecting);
      });
    },{threshold:0,rootMargin:"25% 0px 25% 0px"});
    document.querySelectorAll("main section,footer").forEach(function(s){secIO.observe(s);});
  }else{
    tag(document).forEach(function(el){el.classList.add("in","instant");});
  }
  function showHash(){
    if(!location.hash)return;
    var t=null;try{t=document.querySelector(location.hash);}catch(e){}
    if(!t)return;
    if(t.classList.contains("rv")){t.style.opacity="1";t.style.transform="none";}
    t.querySelectorAll(".rv").forEach(function(el){el.style.opacity="1";el.style.transform="none";});
  }
  showHash();
  window.addEventListener("hashchange",showHash);
  window.__revealReady=true;

  /* Press feedback only on plain CTA links/buttons (never sheet/panel controls
     whose own transform would be overridden) */
  document.querySelectorAll("a.btn,a.big-cta,a.cta,button.btn").forEach(function(el){
    if(el.closest("form,.panel,.mki-sheet,.kaiye-sheet-backdrop"))return;
    el.classList.add("mrk-pressable");
  });

  var vtOK=("startViewTransition" in document)&&
    window.CSS&&CSS.supports&&CSS.supports("view-transition-name: mrk-hero");
  try{
    if(vtOK&&sessionStorage.getItem("mrk-vt")){
      sessionStorage.removeItem("mrk-vt");
      var dest=document.querySelector("main,.wrap,body>section");
      if(dest)dest.style.viewTransitionName="mrk-hero";
    }
  }catch(e){}

  var navigating=false;
  document.addEventListener("click",function(ev){
    if(navigating||ev.defaultPrevented||ev.button!==0||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey)return;
    var a=ev.target.closest?ev.target.closest("a[href]"):null;
    if(!a||a.target==="_blank"||a.hasAttribute("download")||a.dataset.noMotion!==undefined)return;
    var href=a.getAttribute("href");
    if(!href||href.charAt(0)==="#"||/^(mailto:|tel:|javascript:)/i.test(href))return;
    var url;
    try{url=new URL(a.href,location.href);}catch(e){return;}
    if(url.origin!==location.origin)return;
    if(url.pathname===location.pathname&&url.search===location.search)return;
    try{sessionStorage.setItem("mrk-nav","1");}catch(e){}
    if(vtOK){
      var hero=a.closest(".tile,.step-card,.num-card,.card,.big-cta,.btn")||a;
      hero.style.viewTransitionName="mrk-hero";
      try{sessionStorage.setItem("mrk-vt","1");}catch(e){}
      return;
    }
    ev.preventDefault();
    navigating=true;
    var r=a.getBoundingClientRect(),cs=getComputedStyle(a);
    var z=document.createElement("div");
    z.className="mrk-zoom";
    var bg=cs.backgroundImage!=="none"?cs.backgroundImage:cs.backgroundColor;
    if(bg==="rgba(0, 0, 0, 0)"||bg==="transparent")
      bg="linear-gradient(160deg,#1e4a3c,#0b2a1f)";
    z.style.background=bg;
    z.style.borderRadius=cs.borderRadius;
    z.style.transform="translate3d("+r.left+"px,"+r.top+"px,0) scale("+
      Math.max(r.width/window.innerWidth,0.01)+","+Math.max(r.height/window.innerHeight,0.01)+")";
    document.body.appendChild(z);
    requestAnimationFrame(function(){requestAnimationFrame(function(){
      z.style.transform="translate3d(0,0,0) scale(1,1)";
    });});
    setTimeout(function(){location.href=url.href;},400);
    setTimeout(function(){navigating=false;z.remove();},2500);
  });
})();
