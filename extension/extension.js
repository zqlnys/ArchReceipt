'use strict';
importScripts('src/labels.js', 'src/picker.js');
// Only transfer the public-shaped repository coordinates to a local extension page.
// No access tokens, query parameters, fragments, issue paths or page contents.
function project(url) {
  try {
    const u = new URL(url);
    if (u.origin!=='https://github.com' || u.username || u.password) return '';
    const [,owner,repo,area,tag,...parts]=u.pathname.split('/');
    if(!owner||!repo||['settings','organizations','orgs','users','marketplace','topics','features'].includes(owner)) return '';
    const address=owner+'/'+repo+(area==='releases'&&tag==='tag'&&parts.length?'/releases/tag/'+parts.join('/'):'');
    const parsed=globalThis.ArchPicker.parseRepo(address);
    return parsed.repo+(parsed.tag?'/releases/tag/'+encodeURIComponent(parsed.tag):'');
  } catch { return ''; }
}
chrome.action.onClicked.addListener(tab=>{
  const source=project(tab.url);
  const page=chrome.runtime.getURL('index.html');
  chrome.tabs.create({url:page+(source?'#repo='+encodeURIComponent(source):'')});
});
