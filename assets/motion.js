(function(){
  "use strict";
  var reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var root=document.documentElement;

  try{
    if(!reduced&&sessionStorage.getItem("mrk-nav")){
      sessionStorage.removeItem("mrk-nav");
      root.classList.add("mrk-enter");
      setTimeout(function(){root.classList.remove("mrk-enter");},700);
    }
  }catch(e){}
  window.addEventListener("pageshow",function(e){
    document.querySelectorAll(".mrk-zoom").forEach(function(z){z.remove();});
    if(e.persisted&&!reduced){
      root.classList.add("mrk-back");
      setTimeout(function(){root.classList.remove("mrk-back");},600);
    }
  });

  if(reduced){root.classList.remove("reveal-js");window.__revealReady=true;return;}
  root.classList.add("reveal-js");

  var SEL=[".hero-copy>*",".kaiye-fig",".lang-demo","main section h2","main section .lede",
    ".rail>*",".rail-nav",".who-note",".wall-note",".about>img",".about>div>*",".stats>*",
    ".works>*",".tile",".vault",".live-card",".num-card",".kaiye-big",".big-cta",".step-card",
    ".steps-cta",".price-note",".faq details",".final>*","footer>*",
    ".wrap>.card",".wrap>section",".card",".pack",".plan","article",".panel","h1"].join(",");
  var io=null;
  function taggable(el){
    if(el.classList.contains("rv"))return false;
    if(el.closest("header,nav,.mki-sheet,.kaiye-sheet-backdrop,[hidden]"))return false;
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
  if("IntersectionObserver" in window){
    io=new IntersectionObserver(function(entries){
      var entering=entries.filter(function(e){return e.isIntersecting;})
        .sort(function(a,b){return (a.target.compareDocumentPosition(b.target)&Node.DOCUMENT_POSITION_FOLLOWING)?-1:1;});
      entering.forEach(function(e,i){
        e.target.style.setProperty("--rd",(Math.min(i,6)*90)+"ms");
        e.target.classList.add("in");
      });
      entries.forEach(function(e){
        if(e.isIntersecting)return;
        e.target.style.setProperty("--rd","0ms");
        e.target.style.setProperty("--rv-y",e.boundingClientRect.top<0?"-36px":"42px");
        e.target.classList.remove("in");
      });
    },{threshold:.1,rootMargin:"0px 0px -5% 0px"});
    tag(document);
    if("MutationObserver" in window){
      var mo=new MutationObserver(function(muts){
        muts.forEach(function(m){
          m.addedNodes.forEach(function(n){
            if(n.nodeType!==1)return;
            if(n.matches&&n.matches(SEL)&&taggable(n)){n.classList.add("rv");io.observe(n);}
            tag(n);
          });
        });
      });
      mo.observe(document.body,{childList:true,subtree:true});
    }
  }else{
    tag(document).forEach(function(el){el.classList.add("in","instant");});
  }
  function showHash(){
    if(!location.hash)return;
    var t=null;try{t=document.querySelector(location.hash);}catch(e){}
    if(!t)return;
    if(t.classList.contains("rv"))t.classList.add("in");
    t.querySelectorAll(".rv").forEach(function(el){el.classList.add("in");});
  }
  showHash();
  window.addEventListener("hashchange",showHash);
  window.__revealReady=true;

  document.querySelectorAll("a,button").forEach(function(el){
    if(el.closest("form"))return;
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
    z.style.left=r.left+"px";z.style.top=r.top+"px";
    z.style.width=r.width+"px";z.style.height=r.height+"px";
    z.style.borderRadius=cs.borderRadius;
    z.style.background=cs.backgroundImage!=="none"?cs.backgroundImage:cs.backgroundColor;
    if(z.style.background==="rgba(0, 0, 0, 0)"||z.style.background==="transparent")
      z.style.background="linear-gradient(160deg,#1e4a3c,#0b2a1f)";
    document.body.appendChild(z);
    requestAnimationFrame(function(){requestAnimationFrame(function(){
      z.style.left="0px";z.style.top="0px";
      z.style.width=window.innerWidth+"px";z.style.height=window.innerHeight+"px";
      z.style.borderRadius="0px";
    });});
    setTimeout(function(){location.href=url.href;},480);
    setTimeout(function(){navigating=false;z.remove();},2500);
  });
})();
