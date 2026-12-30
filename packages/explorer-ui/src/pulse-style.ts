export const style=`*{box-sizing:border-box}:host{--bg:#fff;--side:#f8f8f8;--ink:#1a1c1f;--text:#404347;--muted:#80848a;--line:#00000013;--hover:#0000000e;--blue:#2668cc;--panel:#fff;--shade:0 12px 38px #121a2920,0 2px 8px #121a2908;color-scheme:light}
:host-context(.dark),:host-context([data-theme=dark]){--bg:#171717;--panel:#242424;--side:#111;--ink:#f4f4f4;--text:#ddd;--muted:#a5a5a5;--line:#ffffff1b;--hover:#ffffff10;--blue:#75aeff;--shade:0 14px 40px #0006,0 2px 6px #0003;color-scheme:dark}
:host{font:14px/1.5 "Segoe UI Variable Text","Segoe UI","Microsoft YaHei UI",sans-serif;color:var(--ink)}
svg{width:19px;height:19px;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round;fill:none;flex:none}
button,input,textarea,a{font:inherit;color:inherit}button,a{display:inline-flex;align-items:center;justify-content:center;gap:7px;background:none;border:0;text-decoration:none;padding:0;cursor:pointer;border-radius:9px;transition:background .14s}
button:hover,a:hover,button[aria-expanded=true]{background:var(--hover)}button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--blue);outline-offset:1px}
b,strong,h1,h2{font-weight:610}h1,h2,p{margin:0}small{font-size:12px;color:var(--muted)}[hidden]{display:none!important}
.row{display:flex;align-items:center;gap:8px}.grow{flex:1;min-width:0}.icon{width:32px;height:32px;flex:none}#float{position:fixed;top:52px;right:17px;z-index:4;width:min(389px,calc(100vw - 24px));border:1px solid var(--line);border-radius:19px;background:var(--panel);box-shadow:var(--shade);overflow:hidden;transform-origin:calc(100% - 136px) top;display:flex;flex-direction:column;max-height:calc(100dvh - 66px);outline:none}
#float.toast{width:min(350px,calc(100vw - 24px));right:17px;border-radius:18px}
#float.toast.open{animation:arrival .18s cubic-bezier(.18,.8,.2,1) both}#float.closing{animation:depart .17s ease both;pointer-events:none}
@keyframes arrival{from{opacity:0;transform:translateY(-9px) scale(.966)}to{opacity:1;transform:none}}
@keyframes depart{from{opacity:1;transform:none}to{opacity:0;transform:translateY(-5px) scale(.98)}}
#float .icon{width:28px;height:28px;color:var(--text);border-radius:8px}#float .icon svg{width:17px;height:17px}
.fhead{padding:12px 13px 12px 18px;min-height:53px;flex:none;border-bottom:1px solid var(--line);gap:4px}
.fhead h2{font-size:15px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.author b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.scroll{overflow:auto;scrollbar-width:thin;scrollbar-color:var(--line) transparent;overscroll-behavior:contain;min-height:0;max-height:min(516px,calc(100dvh - 125px))}
.entry,.notice,.detail{position:relative;display:block;width:100%;font-size:14px;line-height:1.58;text-align:left}
.author{gap:8px;font-size:13.5px;min-width:0}.avatar{height:25px;width:25px;border-radius:50%;object-fit:cover;background:var(--hover);flex:none;box-shadow:0 0 0 1px var(--line)}
.author time{font-size:12px;color:var(--muted);flex:none;white-space:nowrap}.author .dot{margin-left:auto;background:var(--blue);height:6px;width:6px;border-radius:50%}

.thumb{width:74px;height:55px;border-radius:9px;overflow:hidden;position:relative;flex:none;background:var(--side)}
.thumb img{object-fit:cover;width:100%;height:100%;display:block}
.play{position:absolute;inset:0;display:grid;place-items:center;background:#0001}.play svg{color:white;fill:white;border-radius:50%;background:#0007;width:24px;height:24px;padding:6px}
.notice{padding:15px 16px 14px;cursor:pointer;border-radius:0;overflow:auto}.notice:hover{background:none}
.notice .author{padding-right:26px}.notice .avatar,.detail .avatar{width:28px;height:28px}
.notice .words{margin:11px 0 0;line-height:1.65;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.banner{margin-top:12px;overflow:hidden;position:relative;border-radius:11px;display:block;width:100%;background:var(--side)}.banner img{width:100%;height:150px;display:block;object-fit:cover}
.toast .close{position:absolute;right:7px;top:15px}
#timer{height:2px;position:absolute;bottom:0;left:11px;right:11px;transform-origin:left;background:var(--blue);opacity:.45}
.detail{padding:16px 18px 18px}.detail p{white-space:pre-wrap;margin:14px 0;overflow-wrap:anywhere}.detail .banner img{height:auto;max-height:310px;object-fit:contain}
.detail .orig{font-size:13px;color:var(--blue);gap:4px;padding:5px 0;margin-top:10px}.orig svg{width:15px}.orig:hover{background:none;text-decoration:underline}
blockquote{margin:12px 0 0;padding:12px;border:1px solid var(--line);border-radius:12px;font-size:13px;color:var(--text);overflow-wrap:anywhere}
#float .menu{padding:6px}.account{display:flex;padding:8px 10px;width:100%;justify-content:flex-start;gap:11px;text-align:left}.account svg{width:17px}.account .avatar{width:28px;height:28px}
.account small{display:block}.account .toggle{font-size:13px;border-radius:20px;padding:4px 11px;background:var(--hover)}
.account .off{background:var(--ink);color:var(--bg)}.account input{font-size:14px;padding:7px 10px;flex:1;min-width:0;background:var(--side);border:1px solid var(--line);border-radius:9px;color:var(--ink)}.account form{display:flex;width:100%}
.muted{color:var(--muted);font-size:12px;padding:4px 12px 10px}.fresh{font-size:12px;color:var(--blue);padding:7px 0;border-bottom:1px solid var(--line);border-radius:0}
dialog{border:none;border-radius:16px;background:transparent;padding:0;max-width:93vw}dialog img{display:block;max-width:93vw;max-height:90vh}dialog::backdrop{background:#000b}
@media(prefers-reduced-motion:reduce){*{animation-duration:1ms!important;transition:none!important}#timer{display:none}}
.feed .fhead{border-bottom:none;padding-bottom:6px;min-height:46px}
.feed .fhead h2{font-size:16px}.checked{font-size:11px;font-variant-numeric:tabular-nums;white-space:nowrap}
#float.feed,#float.profile,#float.detailView{width:min(410px,calc(100vw - 24px))}
.feed .scroll,.profile .scroll{max-height:none;flex:1}
#float.feed,#float.profile{height:min(624px,calc(100dvh - 70px))}
.rail{display:flex;flex:none;overflow:auto;scroll-snap-type:x mandatory;scrollbar-width:none;margin:0 10px;overscroll-behavior:contain;padding:1px 0 4px}
.rail button{width:20%;flex:none;display:flex;flex-direction:column;scroll-snap-align:start;justify-content:flex-start;padding:8px 1px 5px;gap:7px;font-size:11.5px;line-height:15px;letter-spacing:-.1px;text-align:center;color:var(--text)}
.rail button span{width:100%;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.rail .avatar{width:clamp(40px,11vw,46px);height:clamp(40px,11vw,46px);outline:1px solid var(--line);outline-offset:2px}
.rail .new .avatar{outline:2px solid var(--blue)}
.rail button{user-select:none;touch-action:none}
.rail.sorting{scroll-snap-type:none;cursor:grabbing;overflow-anchor:none}
.rail.sorting button{pointer-events:none}
.rail .slot{visibility:hidden}
.avatar.lifted{position:fixed;transform:translate(-50%,-60%) scale(1.12);left:0;top:0;z-index:1;width:clamp(40px,11vw,46px);height:clamp(40px,11vw,46px);background:var(--side);box-shadow:0 6px 16px #0003,0 0 0 2px var(--panel);pointer-events:none}
.translation{margin-top:11px;color:var(--muted);font-size:12px;gap:5px}
.translation svg{width:15px;height:15px}
.translation button{color:var(--blue);padding:2px 0;border-radius:3px}
.translation button:hover{background:none;text-decoration:underline}
.translation:not([hidden])+p{margin-top:5px}
.rail button:focus-visible{outline-offset:-2px}.rail button:hover{color:var(--ink)}
#float .fhead .flip{width:23px;color:var(--muted);border-radius:6px}
#float .flip:disabled{opacity:.25;cursor:default;background:none}
#float .flip svg{width:15px}.forward svg{transform:rotate(180deg)}
.sep{display:flex;align-items:center;gap:12px;color:var(--muted);font-size:12px;flex:none;margin:1px 17px 4px}
.sep:before,.sep:after{content:'';height:1px;background:var(--line);flex:1}
.entry{content-visibility:auto;contain-intrinsic-size:auto 112px;display:flex;align-items:flex-start;text-align:left;gap:11px;padding:14px 17px;border-radius:0}
.entry .avatar{width:33px;height:33px;margin-top:2px}
.entry b{font-weight:550;color:var(--text);font-size:13px}
.entry time{display:block;font-size:12px;line-height:17px;color:var(--muted);margin-top:4px}
.entry .words{line-height:1.55;margin-top:3px;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.entry .thumb{width:26%;height:auto;aspect-ratio:1.56;align-self:center}
.entry .dot{height:6px;width:6px;border-radius:50%;background:var(--blue)}
.profile .detail+.detail{border-top:1px solid var(--line)}
.profile .detail{padding:18px 19px}
.profile .detail p{margin:10px 0 12px}.profile .single .banner img{max-height:226px;object-fit:cover}.profile .single .banner{border-radius:12px}
.profile .single button{cursor:zoom-in}
#float.detailView .scroll{max-height:min(561px,calc(100dvh - 126px))}
.detail .banner{margin:0}.detail .row:last-child{margin-top:13px}
.detail .orig{margin:0}.detail .row:last-child small{font-size:12px}
.detail a:has(.banner){width:100%}
.photos{display:grid;gap:4px;grid-template-columns:repeat(2,minmax(0,1fr));border-radius:10px;overflow:hidden}.photos .banner{border-radius:0}.photos .banner img{height:113px;object-fit:cover}
.profile .scroll,.detailView .scroll{scrollbar-gutter:stable}
.profile .fhead small{padding-right:8px}
@media(max-width:380px){.rail button{width:25%}.entry{padding-inline:12px;gap:8px}.entry .avatar{width:29px;height:29px}}
@media(max-height:490px){.rail .avatar,.avatar.lifted{width:31px;height:31px}.rail button{gap:5px}.rail button span{-webkit-line-clamp:1}}
.single button,.single a{width:100%} .single button .banner,.single a .banner{margin-top:0}blockquote .single{margin-top:12px}
#float{z-index:2147483645} .avatar{display:grid;place-items:center;overflow:hidden;font-weight:600}.avatar img{width:100%;height:100%;object-fit:cover}
.avatar[aria-busy]{grid-template:100% / 100%}.avatar[aria-busy] img{visibility:hidden;grid-area:1/1}
.avatar[aria-busy]::before{content:"";grid-area:1/1;width:50%;aspect-ratio:1;box-sizing:border-box;border:2px solid var(--muted);border-right-color:transparent;border-radius:50%}
@media(prefers-reduced-motion:no-preference){.avatar[aria-busy]::before{animation:spin .8s linear infinite}}
@keyframes spin{to{rotate:360deg}}
.banner{padding:0}.menu .account .grow{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.menu form{display:flex;align-items:center}
.empty{padding:34px 20px;text-align:center;color:var(--muted)}
.fresh{width:100%;flex:none}.entry .grow{overflow:hidden}.entry b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.notice .words{overflow-wrap:anywhere}.notice{max-height:inherit}
`;
