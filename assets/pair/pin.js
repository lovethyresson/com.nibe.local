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
        // The content's own bottom, not the body's height: Homey's page can give the body the
        // screen's height already, which left no room to find (seen on the phone).
        var body = getComputedStyle(document.body);
        var scrolled = document.body.scrollTop + (document.scrollingElement || document.documentElement).scrollTop;
        var bottom = 0;
        Array.prototype.forEach.call(document.body.children, function (n) {
            if (n.tagName === 'SCRIPT' || !n.getClientRects().length) return;
            bottom = Math.max(bottom, n.getBoundingClientRect().bottom + (parseFloat(getComputedStyle(n).marginBottom) || 0));
        });
        var used = bottom + scrolled + parseFloat(body.paddingBottom) + parseFloat(body.borderBottomWidth) + parseFloat(body.marginBottom);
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
