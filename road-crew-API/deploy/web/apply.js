// Submits the partner and club-programme forms to POST /v1/applications.
//
// One script for four pages (two forms × two languages). Nothing in here is
// translated: the form element carries data-ok and data-bad, so every word the
// visitor reads lives in the HTML next to the rest of that page's copy.
//
// The form is a real <form> with real required attributes, so it validates and
// submits without this file having run — it just posts to the API the old way
// and the visitor lands on a JSON page. This upgrades that to staying put.
(function () {
  var API = '__API_BASE__';

  function submit(form) {
    var msg = form.querySelector('.form-msg');
    var button = form.querySelector('button[type=submit]');
    var body = { kind: form.getAttribute('data-kind') };
    // Every named control, as typed. The honeypot is one of them: it is sent
    // exactly like the rest so that a filler cannot tell it apart.
    var fields = form.querySelectorAll('input[name], select[name], textarea[name]');
    for (var i = 0; i < fields.length; i++) {
      body[fields[i].name] = fields[i].value;
    }

    msg.textContent = '';
    msg.className = 'form-msg';
    button.disabled = true;

    fetch(API + '/v1/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
      .then(function (r) {
        if (r.ok) {
          form.reset();
          msg.className = 'form-msg ok';
          msg.textContent = form.getAttribute('data-ok');
          return;
        }
        msg.className = 'form-msg bad';
        // 429 is the only failure worth its own sentence: it is the only one
        // the visitor fixes by waiting rather than by editing a field.
        msg.textContent = r.status === 429
          ? form.getAttribute('data-busy')
          : form.getAttribute('data-bad');
      })
      .catch(function () {
        msg.className = 'form-msg bad';
        msg.textContent = form.getAttribute('data-bad');
      })
      .then(function () { button.disabled = false; });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var forms = document.querySelectorAll('form[data-kind]');
    for (var i = 0; i < forms.length; i++) {
      forms[i].addEventListener('submit', function (e) {
        e.preventDefault();
        submit(e.target);
      });
    }
  });
})();
