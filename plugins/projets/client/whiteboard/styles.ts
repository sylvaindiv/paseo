export const styles = `
.wp-board{height:100%;min-height:0;display:grid;grid-template-rows:auto minmax(0,1fr);background:var(--board-bg);color:var(--board-text)}
.wp-board *{box-sizing:border-box}
.wp-board h1,.wp-board h2,.wp-board h3,.wp-board p{margin:0}
.wp-board button{font:inherit;color:inherit;cursor:pointer}
.wp-board-header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 20px;border-bottom:1px solid var(--board-line)}
.wp-board-header h1{font-size:19px;font-weight:650}
.wp-board-header p,.wp-board-caption{color:var(--board-muted);font-size:12px}
.wp-board-area{display:grid;grid-template-columns:minmax(0,1fr) clamp(285px,30%,405px);min-height:0}
.wp-board-body{display:flex;flex-direction:column;min-width:0;min-height:0}
.wp-board-tools{display:flex;align-items:center;gap:8px;padding:7px 12px;border-bottom:1px solid var(--board-line);color:var(--board-muted);font-size:12px}
.wp-board-tools button,.wp-board-header button{background:var(--board-card);border:1px solid var(--board-line);border-radius:6px;padding:4px 9px;font-size:12px}
.wp-board-surface{flex:1;min-height:0;overflow:hidden;position:relative;background-image:radial-gradient(var(--board-line) 1px,transparent 1px);background-size:18px 18px;cursor:grab;touch-action:none}
.wp-board-surface:active{cursor:grabbing}
.wp-board-canvas{position:absolute;top:0;left:0;transform-origin:top left;display:flex;flex-direction:column;gap:18px}
.wp-board-lane{display:grid;gap:9px}
.wp-board-lane h2{font-size:16px;font-weight:650}
.wp-board-cards{display:flex;align-items:flex-start;gap:10px}
.wp-board-arrow{align-self:flex-start;margin-top:20px;color:var(--board-muted);font-size:21px}
.wp-board-card{width:242px;flex-shrink:0;display:flex;flex-direction:column;gap:7px;padding:10px;border:1px solid var(--board-line);border-radius:9px;background:var(--board-card);cursor:default}
.wp-board-card h3{font-size:14px}
.wp-board-card p{font-size:12px;color:var(--board-muted);line-height:1.35}
.wp-board-card-meta{display:flex;justify-content:space-between;gap:6px;align-items:center}
.wp-board-tag{font-size:11px;color:var(--board-muted)}
.wp-board-preview{display:block;width:100%;height:111px;object-fit:cover;object-position:top;background:var(--board-bg);border-radius:5px;border:1px solid var(--board-line)}
.wp-board button.wp-board-preview{padding:0;overflow:hidden;position:relative}
.wp-board-preview img{display:block;width:100%;height:100%;object-fit:cover;object-position:top}
.wp-board-preview span{position:absolute;bottom:5px;right:5px;padding:3px 6px;border-radius:4px;background:var(--board-card);font-size:11px}
.wp-board-card details{font-size:11px;color:var(--board-muted)}
.wp-board-card summary{cursor:pointer}
.wp-board-card ul{margin:4px 0 0;padding-left:14px}
.wp-board-todos{display:flex;flex-direction:column;overflow:auto;min-width:0;min-height:0;border-left:1px solid var(--board-line);background:var(--board-card)}
.wp-board-todos h2{padding:13px 15px 2px;font-size:15px}
.wp-board-todos>p{padding:0 15px 8px}
.wp-board-content-message{padding:18px;color:var(--board-muted)}
.wp-things{padding:0 15px 12px;font-size:13px}
.wp-things ul{margin:0 0 8px;padding:0;list-style:none}
.wp-things li{display:flex;align-items:start;gap:8px;padding:9px 0;border-bottom:1px solid var(--board-line)}
.wp-things li span{flex:1}
.wp-things button,.wp-things input:not([type=checkbox]){background:var(--board-bg);color:inherit;border:1px solid var(--board-line);border-radius:5px;padding:5px 7px;font:inherit}
.wp-things form{display:flex;flex-wrap:wrap;gap:5px;width:100%}
.wp-things input:not([type=checkbox]){min-width:0;flex:1}
.wp-things input[type=checkbox]{margin:3px 0 0}
.wp-things [role=alert]{padding:6px 0}
@media(max-width:680px){
  .wp-board-area{grid-template-columns:1fr;grid-template-rows:minmax(290px,60%) minmax(120px,1fr);overflow:auto}
  .wp-board-todos{border-left:0;border-top:1px solid var(--board-line)}
}
`;
