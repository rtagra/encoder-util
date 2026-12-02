// encoder-util — Whiteboard. All client-side, nothing leaves the browser.
// Vector model: every stroke / shape / text / comment is an object, redrawn
// on each change. Undo/redo are snapshots of the object list; the board
// autosaves to localStorage and is restored on load.
(function(){
  var KEY='encoder-util-whiteboard-v1';
  var canvas=$('wb-canvas'), ctx=canvas.getContext('2d');
  var textInput=$('wb-text-input');
  var noteInput=$('wb-note-input');
  var objects=[], undoStack=[], redoStack=[];
  var tool='pen', color='#111827', width=3, fontSize=20;
  // Paint-bucket cursor for the Fill tool: a bucket emoji as an SVG data URI,
  // tilted -45° so it looks like it is pouring; hotspot at the drip (4,12).
  var BUCKET_CURSOR='url("data:image/svg+xml;utf8,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%2232%22%20height=%2232%22%3E%3Ctext%20x=%226%22%20y=%2224%22%20font-size=%2220%22%20transform=%22rotate%28-45%2016%2016%29%22%3E%F0%9F%AA%A3%3C/text%3E%3C/svg%3E") 4 12, pointer';
  var drawing=false, startPt=null, current=null, lastErasePt=null, commentDraft=null;
  var dpr=window.devicePixelRatio||1, cssW=0, cssH=560;

  function save(){
    try{ localStorage.setItem(KEY, JSON.stringify(objects)); }catch(e){ /* storage full/blocked — board still works in memory */ }
  }
  function load(){
    try{
      var raw=localStorage.getItem(KEY);
      if(raw){ var parsed=JSON.parse(raw); if(Array.isArray(parsed)) objects=parsed; }
    }catch(e){ objects=[]; }
  }
  function snapshot(){ return JSON.stringify(objects); }
  function pushHistory(){
    undoStack.push(snapshot());
    if(undoStack.length>50) undoStack.shift();
    redoStack.length=0;
    updateUndoButtons();
  }
  function undo(){
    if(!undoStack.length) return;
    redoStack.push(snapshot());
    objects=JSON.parse(undoStack.pop());
    save(); draw(); updateUndoButtons();
  }
  function redo(){
    if(!redoStack.length) return;
    undoStack.push(snapshot());
    objects=JSON.parse(redoStack.pop());
    save(); draw(); updateUndoButtons();
  }
  function updateUndoButtons(){
    $('wb-undo').disabled=!undoStack.length;
    $('wb-redo').disabled=!redoStack.length;
  }

  function resize(){
    var rect=canvas.getBoundingClientRect();
    cssW=Math.max(320, Math.floor(rect.width));
    canvas.width=Math.floor(cssW*dpr);
    canvas.height=Math.floor(cssH*dpr);
    canvas.style.height=cssH+'px';
    draw();
  }

  function draw(){
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,cssW,cssH);
    // light dot grid — helps line up boxes and arrows
    ctx.fillStyle='#e5e7eb';
    for(var gx=24; gx<cssW; gx+=24) for(var gy=24; gy<cssH; gy+=24) ctx.fillRect(gx,gy,1.5,1.5);
    objects.forEach(drawObject);
    if(current) drawObject(current);
    if(commentDraft) drawComment(commentDraft, true); // live note preview while typing
  }
  function drawObject(o){
    ctx.strokeStyle=o.c; ctx.fillStyle=o.c;
    ctx.lineWidth=o.w||3; ctx.lineCap='round'; ctx.lineJoin='round';
    if(o.t==='pen'){
      ctx.beginPath();
      o.pts.forEach(function(p,i){ i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]); });
      ctx.stroke();
    }else if(o.t==='line'){
      ctx.beginPath(); ctx.moveTo(o.x1,o.y1); ctx.lineTo(o.x2,o.y2); ctx.stroke();
    }else if(o.t==='rect'){
      var rx=Math.min(o.x1,o.x2), ry=Math.min(o.y1,o.y2), rw=Math.abs(o.x2-o.x1), rh=Math.abs(o.y2-o.y1);
      if(o.f){ ctx.fillStyle=o.fc||o.c; ctx.fillRect(rx,ry,rw,rh); }
      ctx.strokeRect(rx,ry,rw,rh);
    }else if(o.t==='ellipse'){
      ctx.beginPath();
      ctx.ellipse((o.x1+o.x2)/2, (o.y1+o.y2)/2, Math.abs(o.x2-o.x1)/2, Math.abs(o.y2-o.y1)/2, 0, 0, Math.PI*2);
      if(o.f){ ctx.fillStyle=o.fc||o.c; ctx.fill(); }
      ctx.stroke();
    }else if(o.t==='arrow'){
      drawArrow(o.x1,o.y1,o.x2,o.y2);
    }else if(o.t==='diamond'){
      var dx1=Math.min(o.x1,o.x2), dx2=Math.max(o.x1,o.x2), dy1=Math.min(o.y1,o.y2), dy2=Math.max(o.y1,o.y2);
      ctx.beginPath();
      ctx.moveTo((dx1+dx2)/2, dy1);
      ctx.lineTo(dx2, (dy1+dy2)/2);
      ctx.lineTo((dx1+dx2)/2, dy2);
      ctx.lineTo(dx1, (dy1+dy2)/2);
      ctx.closePath();
      if(o.f){ ctx.fillStyle=o.fc||o.c; ctx.fill(); }
      ctx.stroke();
    }else if(o.t==='stickman'){
      drawStickman(o.x1,o.y1,o.x2,o.y2);
    }else if(o.t==='workstation'||o.t==='computer'){ // 'computer' is the old laptop type on saved boards
      drawWorkstation(o.x1,o.y1,o.x2,o.y2);
    }else if(o.t==='cylinder'){
      drawCylinder(o.x1,o.y1,o.x2,o.y2, o.f?(o.fc||o.c):null);
    }else if(o.t==='cloud'){
      drawCloud(o.x1,o.y1,o.x2,o.y2, o.f?(o.fc||o.c):null);
    }else if(o.t==='text'){
      ctx.font=(o.size||20)+'px system-ui, sans-serif';
      ctx.fillText(o.s, o.x, o.y);
    }else if(o.t==='comment'){
      drawComment(o);
    }
  }
  // Comments: a little sticky note — pale yellow box with a folded
  // (dog-eared) top-right corner. Text wraps at COMMENT_MAXW; the box
  // sizes itself to the wrapped lines.
  var COMMENT_FONT=14, COMMENT_PAD=10, COMMENT_MAXW=220, COMMENT_FOLD=12, COMMENT_LINE=COMMENT_FONT+4;
  function wrapComment(s){
    ctx.font=COMMENT_FONT+'px system-ui, sans-serif';
    var words=String(s).split(/\s+/), lines=[], line='';
    words.forEach(function(w){
      var t=line?line+' '+w:w;
      if(ctx.measureText(t).width<=COMMENT_MAXW || !line) line=t;
      else { lines.push(line); line=w; }
    });
    if(line) lines.push(line);
    return lines;
  }
  function commentBox(o){
    var lines=wrapComment(o.s), w=0;
    lines.forEach(function(l){ w=Math.max(w, ctx.measureText(l).width); });
    return {lines:lines, w:Math.ceil(w)+COMMENT_PAD*2, h:lines.length*COMMENT_LINE+COMMENT_PAD*2};
  }
  function drawComment(o, isDraft){
    var b=commentBox(o), x=o.x, y=o.y, w=b.w, h=b.h, f=COMMENT_FOLD;
    if(isDraft){ w=Math.max(w, 240); h=Math.max(h, 38); } // room for the note textarea while typing
    ctx.fillStyle='#fef9c3';
    ctx.beginPath();
    ctx.moveTo(x,y); ctx.lineTo(x+w-f,y); ctx.lineTo(x+w,y+f);
    ctx.lineTo(x+w,y+h); ctx.lineTo(x,y+h); ctx.closePath();
    ctx.fill();
    ctx.strokeStyle='#d4a017'; ctx.lineWidth=1; ctx.stroke();
    ctx.fillStyle='#fde68a'; // the folded corner
    ctx.beginPath(); ctx.moveTo(x+w-f,y); ctx.lineTo(x+w,y+f); ctx.lineTo(x+w,y); ctx.closePath(); ctx.fill();
    ctx.strokeStyle='#d4a017';
    ctx.beginPath(); ctx.moveTo(x+w-f,y); ctx.lineTo(x+w,y+f); ctx.stroke();
    if(!isDraft){ // while typing, the textarea itself shows the text — don't draw it twice
      ctx.fillStyle='#111827';
      ctx.font=COMMENT_FONT+'px system-ui, sans-serif';
      b.lines.forEach(function(l,i){ ctx.fillText(l, x+COMMENT_PAD, y+COMMENT_PAD+COMMENT_FONT+i*COMMENT_LINE); });
    }
  }
  function drawArrow(x1,y1,x2,y2){
    var ang=Math.atan2(y2-y1, x2-x1), head=14;
    ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2,y2);
    ctx.lineTo(x2-head*Math.cos(ang-0.42), y2-head*Math.sin(ang-0.42));
    ctx.moveTo(x2,y2);
    ctx.lineTo(x2-head*Math.cos(ang+0.42), y2-head*Math.sin(ang+0.42));
    ctx.stroke();
  }
  // Predrawn objects scale into the dragged box, like rect/ellipse.
  function drawStickman(x1,y1,x2,y2){
    var left=Math.min(x1,x2), top=Math.min(y1,y2), w=Math.abs(x2-x1), h=Math.abs(y2-y1);
    var cx=left+w/2, headR=Math.max(3, Math.min(w,h)*0.13);
    var headCy=top+headR+h*0.02, shoulderY=headCy+headR+h*0.10, hipY=top+h*0.68;
    var handY=shoulderY+h*0.14, feetY=top+h;
    ctx.beginPath(); // head
    ctx.arc(cx, headCy, headR, 0, Math.PI*2); ctx.stroke();
    ctx.beginPath(); // body, arms, legs
    ctx.moveTo(cx, shoulderY); ctx.lineTo(cx, hipY);
    ctx.moveTo(cx, shoulderY); ctx.lineTo(left+w*0.18, handY);
    ctx.moveTo(cx, shoulderY); ctx.lineTo(left+w*0.82, handY);
    ctx.moveTo(cx, hipY); ctx.lineTo(left+w*0.22, feetY);
    ctx.moveTo(cx, hipY); ctx.lineTo(left+w*0.78, feetY);
    ctx.stroke();
  }
  // Workstation (desktop PC): monitor on a stand with a keyboard slab,
  // plus a tower with a drive slot and a power dot. Thin outline like
  // the laptop it replaces, whatever width is selected.
  function drawWorkstation(x1,y1,x2,y2){
    var saveW=ctx.lineWidth; ctx.lineWidth=1;
    var left=Math.min(x1,x2), top=Math.min(y1,y2), w=Math.abs(x2-x1), h=Math.abs(y2-y1);
    // monitor screen: rounded corners
    strokeRoundRect(left+w*0.04, top+h*0.04, w*0.52, h*0.48, Math.min(w,h)*0.04);
    // stand neck + base
    ctx.beginPath();
    ctx.moveTo(left+w*0.30, top+h*0.52);
    ctx.lineTo(left+w*0.30, top+h*0.68);
    ctx.moveTo(left+w*0.18, top+h*0.68);
    ctx.lineTo(left+w*0.42, top+h*0.68);
    ctx.stroke();
    // keyboard slab
    strokeRoundRect(left+w*0.06, top+h*0.76, w*0.48, h*0.10, Math.min(w,h)*0.03);
    // tower with a drive slot and a power dot
    ctx.strokeRect(left+w*0.64, top+h*0.28, w*0.32, h*0.58);
    ctx.beginPath();
    ctx.moveTo(left+w*0.68, top+h*0.38);
    ctx.lineTo(left+w*0.92, top+h*0.38);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(left+w*0.70, top+h*0.46, Math.min(w,h)*0.015, 0, Math.PI*2);
    ctx.stroke();
    ctx.lineWidth=saveW;
  }
  function strokeRoundRect(x, y, w, h, r){
    r=Math.max(0, Math.min(r, w/2, h/2));
    ctx.beginPath();
    ctx.moveTo(x+r, y);
    ctx.lineTo(x+w-r, y);
    ctx.arcTo(x+w, y, x+w, y+r, r);
    ctx.lineTo(x+w, y+h-r);
    ctx.arcTo(x+w, y+h, x+w-r, y+h, r);
    ctx.lineTo(x+r, y+h);
    ctx.arcTo(x, y+h, x, y+h-r, r);
    ctx.lineTo(x, y+r);
    ctx.arcTo(x, y, x+r, y, r);
    ctx.closePath(); ctx.stroke();
  }
  // Cylinder (database): shallow top ellipse, straight sides, bottom arc.
  // The body is stroked open at the top — the top ellipse's front arc is
  // the rim — so no straight chord cuts across it. Filling the open body
  // path is fine: fill() closes it along the chord, and the separately
  // filled top ellipse covers the rest.
  function cylinderGeom(x1,y1,x2,y2){
    var left=Math.min(x1,x2), top=Math.min(y1,y2), w=Math.abs(x2-x1), h=Math.abs(y2-y1);
    var rx=w/2, ry=Math.max(2, Math.min(h*0.18, w*0.28));
    return {left:left, right:left+w, cx:left+w/2, rx:rx, ry:ry, topCy:top+ry, botCy:top+h-ry};
  }
  function drawCylinder(x1,y1,x2,y2, fill){
    var g=cylinderGeom(x1,y1,x2,y2);
    ctx.beginPath();
    ctx.moveTo(g.left, g.topCy);
    ctx.lineTo(g.left, g.botCy);
    ctx.ellipse(g.cx, g.botCy, g.rx, g.ry, 0, Math.PI, 0, true); // front bottom arc
    ctx.lineTo(g.right, g.topCy);
    if(fill){ ctx.fillStyle=fill; ctx.fill(); }
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(g.cx, g.topCy, g.rx, g.ry, 0, 0, Math.PI*2);
    if(fill){ ctx.fillStyle=fill; ctx.fill(); }
    ctx.stroke();
  }
  // Cloud: two round bumps like a classic cloud icon — a big dome on the
  // left, a smaller bump on the right, flat bottom. Each dome is drawn in
  // two halves so the tops come out round, not pointy; the bottom stays
  // closed so the fill bucket can fill the cloud.
  function drawCloudPath(x1,y1,x2,y2){
    var left=Math.min(x1,x2), top=Math.min(y1,y2), w=Math.abs(x2-x1), h=Math.abs(y2-y1);
    var X=function(f){ return left+w*f; }, Y=function(f){ return top+h*f; };
    ctx.beginPath();
    ctx.moveTo(X(0.08), Y(0.90));
    ctx.quadraticCurveTo(X(0.02), Y(0.70), X(0.10), Y(0.58));
    ctx.quadraticCurveTo(X(0.14), Y(0.10), X(0.34), Y(0.06));
    ctx.quadraticCurveTo(X(0.54), Y(0.02), X(0.52), Y(0.36));
    ctx.quadraticCurveTo(X(0.60), Y(0.24), X(0.70), Y(0.22));
    ctx.quadraticCurveTo(X(0.80), Y(0.20), X(0.88), Y(0.55));
    ctx.quadraticCurveTo(X(0.98), Y(0.68), X(0.92), Y(0.90));
    ctx.lineTo(X(0.08), Y(0.90));
    ctx.closePath();
  }
  function drawCloud(x1,y1,x2,y2, fill){
    drawCloudPath(x1,y1,x2,y2);
    if(fill){ ctx.fillStyle=fill; ctx.fill(); }
    ctx.stroke();
  }

  function pos(e){
    var r=canvas.getBoundingClientRect();
    return [e.clientX-r.left, e.clientY-r.top];
  }
  function newShape(type,p){
    var o={t:type, x1:p[0], y1:p[1], x2:p[0], y2:p[1], c:color, w:width};
    return o;
  }

  // --- eraser: removes any object the pointer touches ---
  function distToSeg(px,py,x1,y1,x2,y2){
    var dx=x2-x1, dy=y2-y1, len2=dx*dx+dy*dy;
    var t=len2?Math.max(0,Math.min(1,((px-x1)*dx+(py-y1)*dy)/len2)):0;
    var cx=x1+t*dx, cy=y1+t*dy;
    return Math.hypot(px-cx, py-cy);
  }
  function hitTest(o, p, r){
    if(o.t==='pen') return o.pts.some(function(q){ return Math.hypot(q[0]-p[0], q[1]-p[1])<=r; });
    if(o.t==='text'){
      ctx.font=(o.size||20)+'px system-ui, sans-serif';
      var w=ctx.measureText(o.s).width;
      return p[0]>=o.x-r && p[0]<=o.x+w+r && p[1]>=o.y-(o.size||20)-r && p[1]<=o.y+r;
    }
    if(o.t==='comment'){
      var b=commentBox(o);
      return p[0]>=o.x-r && p[0]<=o.x+b.w+r && p[1]>=o.y-r && p[1]<=o.y+b.h+r;
    }
    if(o.t==='line'||o.t==='arrow') return distToSeg(p[0],p[1],o.x1,o.y1,o.x2,o.y2)<=r;
    if(o.t==='rect'||o.t==='diamond'||o.t==='stickman'||o.t==='workstation'||o.t==='computer'||o.t==='cylinder'||o.t==='cloud'){
      // touch anywhere on or inside the outline erases it
      var x=Math.min(o.x1,o.x2)-r, y=Math.min(o.y1,o.y2)-r, w=Math.abs(o.x2-o.x1)+2*r, h=Math.abs(o.y2-o.y1)+2*r;
      return p[0]>=x && p[0]<=x+w && p[1]>=y && p[1]<=y+h;
    }
    if(o.t==='ellipse'){
      var cx=(o.x1+o.x2)/2, cy=(o.y1+o.y2)/2, rx=Math.abs(o.x2-o.x1)/2+r, ry=Math.abs(o.y2-o.y1)/2+r;
      if(!rx||!ry) return false;
      return Math.pow((p[0]-cx)/rx,2)+Math.pow((p[1]-cy)/ry,2) <= 1; // on or inside the ellipse
    }
    return false;
  }
  function eraseAt(p){
    var before=objects.length;
    objects=objects.filter(function(o){ return !hitTest(o,p,12); });
    if(objects.length!==before){ save(); draw(); } // save here: a single click-erase has no drag/pointerup
  }

  // --- fill bucket: click a rectangle, ellipse, diamond, cylinder or cloud to fill it ---
  // Topmost shape wins; the fill uses the currently selected colour and
  // leaves the outline colour alone (o.fc, falling back to o.c).
  function shapeAt(p){
    for(var i=objects.length-1;i>=0;i--){
      var o=objects[i];
      if(o.t!=='rect' && o.t!=='ellipse' && o.t!=='diamond' && o.t!=='cylinder' && o.t!=='cloud') continue;
      var x1=Math.min(o.x1,o.x2), x2=Math.max(o.x1,o.x2), y1=Math.min(o.y1,o.y2), y2=Math.max(o.y1,o.y2);
      if(o.t==='rect'){
        if(p[0]>=x1&&p[0]<=x2&&p[1]>=y1&&p[1]<=y2) return o;
      }else if(o.t==='ellipse'){
        var cx=(x1+x2)/2, cy=(y1+y2)/2, rx=(x2-x1)/2, ry=(y2-y1)/2;
        if(rx>0&&ry>0&&Math.pow((p[0]-cx)/rx,2)+Math.pow((p[1]-cy)/ry,2)<=1) return o;
      }else if(o.t==='diamond'){ // |dx|/hw + |dy|/hh <= 1 (corners of the box are outside)
        var dcx=(x1+x2)/2, dcy=(y1+y2)/2, hw=(x2-x1)/2, hh=(y2-y1)/2;
        if(hw>0&&hh>0&&(Math.abs(p[0]-dcx)/hw+Math.abs(p[1]-dcy)/hh)<=1) return o;
      }else if(o.t==='cylinder'){ // top ellipse, body rect, or front bottom half-ellipse
        var g=cylinderGeom(o.x1,o.y1,o.x2,o.y2);
        var inTop=Math.pow((p[0]-g.cx)/g.rx,2)+Math.pow((p[1]-g.topCy)/g.ry,2)<=1;
        var inBody=p[0]>=g.left&&p[0]<=g.right&&p[1]>=g.topCy&&p[1]<=g.botCy;
        var inBot=p[1]>=g.botCy&&Math.pow((p[0]-g.cx)/g.rx,2)+Math.pow((p[1]-g.botCy)/g.ry,2)<=1;
        if(inTop||inBody||inBot) return o;
      }else if(o.t==='cloud'){
        drawCloudPath(o.x1,o.y1,o.x2,o.y2);
        if(ctx.isPointInPath(p[0],p[1])) return o;
      }
    }
    return null;
  }
  function fillAt(p){
    var o=shapeAt(p);
    if(!o) return;
    pushHistory();
    o.f=true; o.fc=color;
    save(); draw();
  }

  // --- pointer handling ---
  canvas.addEventListener('pointerdown', function(e){
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    // Clicking elsewhere commits anything still being typed. The canvas
    // pointerdown prevents the blur that would normally commit it, so the
    // typed text used to be wiped by placeTextInput instead of saved.
    commitText(); commitNote();
    var p=pos(e);
    if(tool==='text'){ placeTextInput(p); return; }
    if(tool==='comment'){ placeNoteInput(p); return; }
    if(tool==='eraser'){ pushHistory(); drawing=true; lastErasePt=p; eraseAt(p); return; }
    if(tool==='fill'){ fillAt(p); return; }
    drawing=true; startPt=p;
    if(tool==='pen') current={t:'pen', pts:[p], c:color, w:width};
    else current=newShape(tool, p);
  });
  canvas.addEventListener('pointermove', function(e){
    if(!drawing) return;
    var p=pos(e);
    if(tool==='eraser'){ eraseAt(p); return; }
    if(tool==='pen'){ current.pts.push(p); draw(); return; }
    current.x2=p[0]; current.y2=p[1]; draw();
  });
  function endStroke(){
    if(!drawing) return;
    drawing=false;
    if(tool==='eraser'){ save(); updateUndoButtons(); return; }
    if(!current) return;
    // ignore accidental clicks with no size
    if(current.t!=='pen' && Math.abs(current.x2-current.x1)<3 && Math.abs(current.y2-current.y1)<3){ current=null; draw(); return; }
    pushHistory();
    objects.push(current); current=null;
    save(); draw();
  }
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', function(){ drawing=false; current=null; draw(); });

  // --- text / comment: click places a small input; Enter / click away commits it ---
  // The same floating input serves both: text places plain text, comment
  // drops a dog-eared note (fixed 14px, dark text on pale yellow).
  function placeTextInput(p){
    var isComment=tool==='comment';
    textInput.dataset.mode=isComment?'comment':'text';
    textInput.style.display='block';
    textInput.style.left=p[0]+'px';
    textInput.style.top=(p[1]-(isComment?COMMENT_FONT:fontSize))+'px';
    textInput.style.fontSize=(isComment?COMMENT_FONT:fontSize)+'px';
    textInput.style.color=isComment?'#111827':color;
    textInput.value='';
    textInput.dataset.x=p[0]; textInput.dataset.y=p[1];
    textInput.focus();
  }
  function commitText(){
    if(textInput.style.display==='none') return; // Enter already committed; blur fires after
    var s=textInput.value.trim();
    textInput.style.display='none';
    if(!s) return;
    pushHistory();
    if(textInput.dataset.mode==='comment'){
      objects.push({t:'comment', x:+textInput.dataset.x, y:+textInput.dataset.y, s:s, c:'#111827'});
    }else{
      objects.push({t:'text', x:+textInput.dataset.x, y:+textInput.dataset.y, s:s, c:color, size:fontSize});
    }
    save(); draw();
  }
  textInput.addEventListener('keydown', function(e){
    if(e.key==='Enter'){ e.preventDefault(); commitText(); }
    if(e.key==='Escape'){ textInput.style.display='none'; }
    e.stopPropagation();
  });
  textInput.addEventListener('blur', commitText);

  // --- comment: the dog-eared square appears as soon as you click, and you
  // type straight into it — a transparent textarea sitting on the live draft
  // box — so a comment never looks like plain text while placing it ---
  function placeNoteInput(p){
    commentDraft={t:'comment', x:p[0], y:p[1], s:'', c:'#111827'};
    noteInput.dataset.x=p[0]; noteInput.dataset.y=p[1];
    noteInput.style.display='block';
    noteInput.style.left=(p[0]+COMMENT_PAD)+'px';
    noteInput.style.top=(p[1]+COMMENT_PAD)+'px';
    noteInput.style.height=COMMENT_LINE+'px';
    noteInput.value='';
    noteInput.focus();
    draw();
  }
  function commitNote(){
    if(noteInput.style.display==='none') return;
    var s=noteInput.value.trim();
    var x=+noteInput.dataset.x, y=+noteInput.dataset.y;
    noteInput.style.display='none';
    commentDraft=null;
    if(!s){ draw(); return; }
    pushHistory();
    objects.push({t:'comment', x:x, y:y, s:s, c:'#111827'});
    save(); draw();
  }
  function cancelNote(){
    noteInput.style.display='none';
    commentDraft=null;
    draw();
  }
  noteInput.addEventListener('input', function(){
    if(!commentDraft) return;
    commentDraft.s=this.value;
    var b=commentBox(commentDraft);
    this.style.height=(Math.max(1, b.lines.length)*COMMENT_LINE)+'px';
    draw();
  });
  noteInput.addEventListener('keydown', function(e){
    if(e.key==='Enter' && !e.shiftKey){ e.preventDefault(); commitNote(); }
    if(e.key==='Escape'){ cancelNote(); }
    e.stopPropagation();
  });
  noteInput.addEventListener('blur', commitNote);

  // --- toolbar ---
  function setTool(t){
    // switching tools commits anything still being typed
    commitText(); commitNote();
    tool=t;
    document.querySelectorAll('[data-tool]').forEach(function(b){ b.classList.toggle('active', b.dataset.tool===t); });
    canvas.style.cursor = (t==='text'||t==='comment') ? 'text' : t==='eraser' ? 'cell' : t==='fill' ? BUCKET_CURSOR : 'crosshair';
    // Contextual controls: text size only for the Text tool, stroke width
    // only for drawing tools. Colour stays visible for both.
    $('wb-fontsize-wrap').style.display = t==='text' ? '' : 'none';
    $('wb-width-wrap').style.display = (t!=='text' && t!=='eraser' && t!=='fill' && t!=='comment') ? '' : 'none';
  }
  document.querySelectorAll('[data-tool]').forEach(function(b){
    b.addEventListener('click', function(){ setTool(b.dataset.tool); });
  });
  document.querySelectorAll('[data-color]').forEach(function(b){
    b.addEventListener('click', function(){
      color=b.dataset.color;
      document.querySelectorAll('[data-color]').forEach(function(x){ x.classList.toggle('active', x===b); });
      $('wb-color').value=color;
    });
  });
  $('wb-color').addEventListener('input', function(){ color=this.value; });
  $('wb-width').addEventListener('change', function(){ width=+this.value; });
  $('wb-fontsize').addEventListener('change', function(){ fontSize=+this.value; });
  $('wb-undo').addEventListener('click', undo);
  $('wb-redo').addEventListener('click', redo);
  $('wb-clear').addEventListener('click', function(){
    if(!objects.length) return;
    if(!confirm('Clear the whole whiteboard?')) return;
    pushHistory(); objects=[]; save(); draw();
  });
  $('wb-download').addEventListener('click', function(){
    var out=document.createElement('canvas');
    out.width=canvas.width; out.height=canvas.height;
    var octx=out.getContext('2d');
    octx.fillStyle='#ffffff'; octx.fillRect(0,0,out.width,out.height);
    octx.drawImage(canvas,0,0);
    var a=document.createElement('a');
    a.download='whiteboard.png';
    a.href=out.toDataURL('image/png');
    a.click();
  });
  document.addEventListener('keydown', function(e){
    if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z' && !e.shiftKey){ e.preventDefault(); undo(); }
    else if((e.ctrlKey||e.metaKey) && (e.key.toLowerCase()==='y' || (e.key.toLowerCase()==='z' && e.shiftKey))){ e.preventDefault(); redo(); }
  });

  var resizeTimer=null;
  window.addEventListener('resize', function(){
    clearTimeout(resizeTimer);
    resizeTimer=setTimeout(resize, 150);
  });

  load();
  setTool('pen');
  // Hover labels: buttons are icon-only; the label pops up for 1 second.
  var tip=document.getElementById('wb-tooltip'), tipTimer=null;
  function showTip(btn){
    if(!tip) return;
    tip.textContent=btn.dataset.label||'';
    tip.style.display='block';
    var r=btn.getBoundingClientRect();
    tip.style.left=Math.max(8, r.left + (r.width - (tip.offsetWidth||0))/2)+'px';
    tip.style.top=(r.top + r.height + 6)+'px';
    clearTimeout(tipTimer);
    tipTimer=setTimeout(function(){ tip.style.display='none'; }, 1000);
  }
  function hideTip(){
    if(!tip) return;
    clearTimeout(tipTimer);
    tip.style.display='none';
  }
  document.querySelectorAll('[data-label]').forEach(function(b){
    b.addEventListener('mouseenter', function(){ showTip(b); });
    b.addEventListener('mouseleave', hideTip);
    b.addEventListener('focus', function(){ showTip(b); });
    b.addEventListener('blur', hideTip);
  });

  updateUndoButtons();
  resize();
})();
