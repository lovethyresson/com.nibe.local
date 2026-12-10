/* The screen's main button sits at the bottom of the view, however short the screen.
 *
 * The leftover height goes into the button's top margin. A flex column would do the same in CSS,
 * but it stops sibling margins collapsing, which moved every setup screen's spacing (measured:
 * 7-12 px per gap). Only the first visible full-width button moves; anything after it follows it.
 * The manual IP field's OK button stays with its field. */
(function () {
    var pinned = null;
    var base = 0;   // the button's own top margin
    var added = 0;  // what this adds to it
    var queued = false;
    function target() {
        var all = document.querySelectorAll('.homey-button-primary-full');
        for (var i = 0; i < all.length; i++) if (all[i].offsetParent && !all[i].closest('details')) return all[i];
        return null;
    }
    function pin() {
        queued = false;
        var button = target();
        if (button !== pinned) {
            if (pinned) pinned.style.marginTop = '';
            pinned = button; added = 0;
            if (button) base = parseFloat(getComputedStyle(button).marginTop) || 0;
        }
        if (!button) return;
        // The bottom of the button and of whatever follows it, up to the body. Not the body's
        // height, nor its children's: Homey wraps the page in a container that fills the screen
        // (#hy-views on the phone), so either reads as full. Paddings on the way up count.
        var bottom = button.getBoundingClientRect().bottom + (parseFloat(getComputedStyle(button).marginBottom) || 0);
        for (var n = button; n && n !== document.body; n = n.parentElement) {
            for (var s = n.nextElementSibling; s; s = s.nextElementSibling) {
                var cs = getComputedStyle(s);
                if (s.tagName === 'SCRIPT' || !s.getClientRects().length || cs.position === 'fixed' || cs.position === 'absolute') continue;
                bottom = Math.max(bottom, s.getBoundingClientRect().bottom + (parseFloat(cs.marginBottom) || 0));
            }
            var ps = n.parentElement && getComputedStyle(n.parentElement);
            if (ps) bottom += (parseFloat(ps.paddingBottom) || 0) + (parseFloat(ps.borderBottomWidth) || 0);
        }
        var body = getComputedStyle(document.body);
        var scrolled = (document.scrollingElement || document.documentElement).scrollTop;
        var used = bottom + scrolled + parseFloat(body.marginBottom);
        var want = Math.max(0, Math.floor(added + window.innerHeight - used));
        // Writes only on a change: the observers below see this write too.
        if (want === added) return;
        added = want;
        button.style.marginTop = want ? (base + want) + 'px' : '';
    }
    function later() { if (!queued) { queued = true; requestAnimationFrame(pin); } }
    // A new screen replaces the content; a draw, a font or an image changes its height.
    new MutationObserver(later).observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class']});
    if (window.ResizeObserver) new ResizeObserver(later).observe(document.body);
    window.addEventListener('resize', later);
    later();
}());
// TEMP(pin-debug): what the phone's webview reports, shown on screen; remove once pinned.
(function () {
    var box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:4px;bottom:4px;z-index:99999;font:10px/1.25 monospace;background:rgba(255,255,0,.9);color:#000;padding:3px 5px;max-width:95vw;white-space:pre-wrap;pointer-events:none';
    function op(n) { var o = 1; for (; n && n.nodeType === 1; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity) || 1; return o; }
    function show() {
        var b = [].slice.call(document.querySelectorAll('.homey-button-primary-full')).filter(function (x) { return x.offsetParent; })[0];
        var back = document.querySelector('.setup-back');
        var cs = back && getComputedStyle(back);
        var path = back && back.querySelector('path');
        var bs = getComputedStyle(document.body), hs = getComputedStyle(document.documentElement);
        box.textContent = 'ih ' + innerHeight + ' vv ' + (window.visualViewport ? Math.round(visualViewport.height) : '-') +
            ' html ' + document.documentElement.offsetHeight + '/' + document.documentElement.scrollHeight + ' ' + hs.overflowY + ' h' + hs.height +
            '\nbody ' + document.body.offsetHeight + '/' + document.body.scrollHeight + ' ' + bs.overflowY + ' h' + bs.height + ' pad ' + bs.padding + ' mar ' + bs.margin +
            '\nbtn ' + (b ? Math.round(b.getBoundingClientRect().bottom) + ' mt ' + b.style.marginTop + ' cmt ' + getComputedStyle(b).marginTop : 'none') +
            '\nkids ' + [].map.call(document.body.children, function (n) { var c = getComputedStyle(n); return n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.split(' ')[0] : '') + ' ' + c.position[0] + ' ' + Math.round(n.getBoundingClientRect().bottom); }).join(', ') +
            '\nback ' + (cs ? 'op ' + op(back) + ' col ' + cs.color + ' bg ' + cs.backgroundColor + ' cls ' + back.className + ' dis ' + back.disabled + ' stroke ' + (path && getComputedStyle(path).stroke) + ' fil ' + cs.filter : 'none');
    }
    document.body.appendChild(box);
    setInterval(show, 1000); show();
}());
