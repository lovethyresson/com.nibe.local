/* Marks the page dark (html.is-dark) when Homey draws it dark, read from the text colour Homey
 * gives the body. The system setting can't decide this: on a phone in dark mode the Homey app
 * still draws the setup sheet light, and the dark rules then put pale grey on white. */
(function () {
    function set() {
        var m = /rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(getComputedStyle(document.body).color);
        var light = m ? (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255 : 0;
        document.documentElement.classList.toggle('is-dark', light > 0.6);
    }
    set();
    // Homey may set its theme after this runs: follow its class and style changes too.
    var watch = new MutationObserver(set);
    watch.observe(document.documentElement, {attributes: true, attributeFilter: ['style']});
    watch.observe(document.body, {attributes: true, attributeFilter: ['class', 'style']});
    window.addEventListener('load', set);
    if (window.matchMedia) {
        var q = matchMedia('(prefers-color-scheme: dark)');
        if (q.addEventListener) q.addEventListener('change', set);
    }
}());
