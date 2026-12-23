'use strict';
// Start-up of the battle page.
(() => {
  const VS = globalThis.VoidSim ?? {};
  const root = document.getElementById('battle');
  if (!VS.battle?.resolve || !VS.battle.botPlan || !VS.battleUi?.createPage) {
    root.textContent = 'Не удалось загрузить бой. Проверьте, что папка src скопирована целиком.';
    root.className = 'b-fail';
    return;
  }
  const el = document.getElementById('toast');
  let timer = 0;
  VS.battleUi.createPage(root, (text) => {
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(timer);
    timer = setTimeout(() => el.classList.remove('show'), 4000);
  });
  // After a mouse click no button keeps the focus, so Enter always means "send the turn".
  // The click may have rebuilt the panel, so blur whatever holds focus now.
  addEventListener('click', (e) => {
    if (e.detail > 0 && document.activeElement?.matches('button, input[type=checkbox]')) document.activeElement.blur();
  });
})();
