const form=document.querySelector('#moderate'), kind=form.querySelector('#kind'), number=form.querySelector('#stopNumber');
kind.onchange=()=>{
  const stop=kind.value==='stop';
  document.querySelector('#stopField').hidden=!stop;
  number.required=stop;
};
form.onsubmit=async event=>{
  event.preventDefault();
  const status=document.querySelector('#status');
  try{
    const u=new URL(form.querySelector('#edition').value);
    const hash=/^#\/edition\/([^/]+)/.exec(u.hash);
    const key=u.searchParams.get('e')||(hash&&decodeURIComponent(hash[1]));
    if(!/^did:[a-z]+:[a-zA-Z0-9.:%-]+~[a-zA-Z0-9._-]{1,120}$/.test(key))throw Error('Enter a published edition link.');
    const target=key+(kind.value==='stop'?'/'+number.value:'');
    const hide=event.submitter.value==='block';
    if(!confirm((hide?'Hide ':'Restore ')+(kind.value==='stop'?'stop '+number.value+' of ':'the entire exhibition ')+key+'?'))return;
    status.textContent='Saving…';
    const response=await fetch('/api/admin/blocks',{method:hide?'POST':'DELETE',redirect:'error',headers:{authorization:'Bearer '+form.querySelector('#token').value,'content-type':'application/json'},
      body:JSON.stringify({kind:kind.value,target,reason:form.querySelector('#reason').value})});
    if(!response.ok)throw Error(response.status===401?'Admin authorization failed.':'The moderation change could not be saved.');
    status.textContent=hide?'Hidden. Cached pages may take a few minutes to update.':'Restored. Cached pages may take a few minutes to update.';
  }catch(error){status.textContent=error.message}
};
