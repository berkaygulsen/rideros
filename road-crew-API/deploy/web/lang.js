// The marketing and legal pages have a real URL per language. Only the utility
// pages — the invite link, the email confirmation, the 404 — carry both at once,
// because they are reached from outside and must read in either language.
// Those pages mark their blocks with data-lang and put a [data-lang-toggle]
// button in the header.
(function () {
  var KEY = 'rideros-lang';

  function apply(lang) {
    document.documentElement.lang = lang;
    var nodes = document.querySelectorAll('[data-lang]');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].classList.toggle('on', nodes[i].getAttribute('data-lang') === lang);
    }
    var button = document.querySelector('[data-lang-toggle]');
    if (button) button.textContent = lang === 'tr' ? 'EN' : 'TR';
    try { localStorage.setItem(KEY, lang); } catch (e) { /* private mode */ }
  }

  var stored = null;
  try { stored = localStorage.getItem(KEY); } catch (e) { /* ignore */ }
  var initial = stored || ((navigator.language || 'tr').slice(0, 2) === 'tr' ? 'tr' : 'en');

  document.addEventListener('DOMContentLoaded', function () {
    apply(initial);
    var button = document.querySelector('[data-lang-toggle]');
    if (button) {
      button.addEventListener('click', function () {
        apply(document.documentElement.lang === 'tr' ? 'en' : 'tr');
      });
    }
  });
})();
