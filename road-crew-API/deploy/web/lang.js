// Two languages, no framework: every translatable block carries data-lang.
// Turkish is the default for the first market; the choice is remembered.
(function () {
  var KEY = 'rideros-lang';
  function apply(lang) {
    document.documentElement.lang = lang;
    var nodes = document.querySelectorAll('[data-lang]');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].classList.toggle('on', nodes[i].getAttribute('data-lang') === lang);
    }
    var button = document.querySelector('.lang');
    if (button) button.textContent = lang === 'tr' ? 'English' : 'Türkçe';
    try { localStorage.setItem(KEY, lang); } catch (e) { /* private mode */ }
  }
  var stored = null;
  try { stored = localStorage.getItem(KEY); } catch (e) { /* ignore */ }
  var initial = stored || ((navigator.language || 'tr').slice(0, 2) === 'tr' ? 'tr' : 'en');
  document.addEventListener('DOMContentLoaded', function () {
    apply(initial);
    var button = document.querySelector('.lang');
    if (button) {
      button.addEventListener('click', function () {
        apply(document.documentElement.lang === 'tr' ? 'en' : 'tr');
      });
    }
  });
})();
