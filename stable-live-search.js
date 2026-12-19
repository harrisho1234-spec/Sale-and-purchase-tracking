// Opt-in for live filters whose renderer replaces the search field.
(function(){
  const composing=new WeakSet(), pending=new WeakMap();
  const selector='input[data-live-search]';
  function preserve(input,scope,render){
    const key=input.dataset.liveSearch;
    const wasFocused=document.activeElement===input;
    const start=input.selectionStart,end=input.selectionEnd,direction=input.selectionDirection;
    const value=input.value;
    render();
    if(!wasFocused||input.isConnected)return;
    const active=document.activeElement;
    const next=[...scope.querySelectorAll(selector)].find(el=>el.dataset.liveSearch===key);
    if(!next||(active!==document.body&&active!==next))return;
    if(next.value!==value)next.value=value;
    next.focus({preventScroll:true});
    if(start!==null&&end!==null)next.setSelectionRange(start,end,direction||'none');
  }
  function apply(input,filter){
    preserve(input,input.closest('#modalBody,#content')||document,()=>filter(input.value));
  }
  // Async pages may paint after the filter returns. Capture the actual field
  // just before the paint, not the one that started the network request.
  window.replaceLiveSearchContent=function(scope,html){
    const active=document.activeElement;
    if(active?.matches(selector)&&scope.contains(active)){
      preserve(active,scope,()=>{scope.innerHTML=html});
    }else scope.innerHTML=html;
  };
  window.applyLiveSearch=function(event,filter){
    const input=event.currentTarget;
    if(composing.has(input)||event.isComposing){pending.set(input,filter);return}
    pending.delete(input);
    apply(input,filter);
  };
  document.addEventListener('compositionstart',event=>{
    if(event.target.matches?.(selector))composing.add(event.target);
  });
  document.addEventListener('compositionend',event=>{
    const input=event.target;
    if(!input.matches?.(selector))return;
    composing.delete(input);
    // Normally the final input event delivers the value; fall back if it does not.
    setTimeout(()=>{
      const filter=pending.get(input);
      pending.delete(input);
      if(filter&&input.isConnected)apply(input,filter);
    },0);
  });
})();
