// Use the quiz's own submit handler so timeouts, correct/wrong results,
// review marks, sync and saved rounds continue through one code path.
export function installAutoWordOrder(root = document) {
  root.addEventListener('click', event => {
    const chip = event.target?.closest?.('.order-line:not(.order-selected) button');
    if (!chip || chip.disabled) return;
    const form = chip.closest('form');
    if (!form?.querySelector('.order-selected')) return;
    setTimeout(() => {
      // Clicking a chip repaints the pool synchronously. When no unused
      // tokens remain, the built-in reorder form enables its submit button.
      if (!form.isConnected || form.querySelector('fieldset')?.disabled) return;
      const check = form.querySelector('button[type="submit"]');
      if (!check || check.disabled || form.querySelector('.order-line:not(.order-selected) button')) return;
      form.requestSubmit(check);
    }, 0);
  }, true);
}
