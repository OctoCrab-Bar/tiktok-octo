'use strict';

(() => {
  const btnReturn = document.getElementById('btnReturn');
  if (btnReturn) {
    btnReturn.addEventListener('click', () => {
      window.octoDocPip?.returnToMain();
    });
  }
})();
