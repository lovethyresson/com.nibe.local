/* global Homey */
// Follow the language of the translated view, even when the phone uses another locale.
(function () {
    var language = Homey.__('pair.language');
    document.documentElement.lang = /^[a-z]{2}$/.test(language) ? language : 'en';
}());
