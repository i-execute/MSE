'use strict';

function embedTheme(source, css) {
  const marker = /^  var CSS = \[\s*\];$/m;
  if (!marker.test(source)) throw new Error('missing empty shell theme declaration');
  return source.replace(marker, () => '  var CSS = ' + JSON.stringify(':host,*{box-sizing:border-box}\n' + css) + ';');
}

module.exports = { embedTheme };
