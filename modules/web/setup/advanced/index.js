import { $, setText } from '../../core/dom.js';
import { copyText } from '../../core/copy.js';
import { createEventLog } from './eventlog.js';
import view from './view.js';

export default {
  id: 'advanced',
  name: 'Advanced',
  icon: 'advanced',
  about: 'Event log and version',
  view,
  mount() {
    const log = createEventLog();
    let version = '';
    // Shows "v2.1.1432"; copying gives the whole version, with the commit, for a bug report.
    $('version').addEventListener('click', async () => {
      setText($('version'), (await copyText(`v${version}`)) ? 'Copied' : 'Could not copy');
      setTimeout(() => setText($('version'), 'Copy'), 1500);
    });

    return {
      hello(message) {
        log.reset(message.log);
        version = typeof message.version === 'string' ? message.version.trim().slice(0, 40) : '';
        $('version-box').hidden = !version;
        setText($('version-text'), `v${version.split('+')[0]}`);
      },
      message: (message) => message.type === 'log' && log.add(message.line),
    };
  },
};
