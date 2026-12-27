/** Opens and closes the phone (LAN) listener and owns its PIN. */
export class Phone {
  constructor({ access, port, makeServer, findAddress, onOff, store = null, log = () => {} }) {
    this.access = access;
    this.store = store;
    this.port = port;
    this.makeServer = makeServer;
    this.findAddress = findAddress;
    this.onOff = onOff;
    this.log = log;
    this.server = null;
    this.url = null;
    this.error = null;
    this.queue = Promise.resolve();
  }

  get on() {
    return this.server !== null;
  }

  info(local) {
    if (!local) return { on: this.on };
    const { pinRequired } = this.access;
    return { on: this.on, url: this.url, pinRequired, ...(pinRequired && { pin: this.access.pin }), ...(this.error && { error: this.error }) };
  }

  /** false (default): any device on the home network can open the phone page; true: a PIN must be typed first. */
  setPinRequired(on) {
    this.access.setPinRequired(on);
    if (this.store) {
      this.store.data.phonePin = on;
      this.store.save();
    }
    if (this.on) this.onOff();
  }

  set(on) {
    this.queue = this.queue.then(() => (on ? this.#enable() : this.#disable())).then(() => this.#remember());
    return this.queue;
  }

  /** Closes the listener because the show is ending: what was chosen stays saved, for a restart. */
  close() {
    this.queue = this.queue.then(() => this.#disable());
    return this.queue;
  }

  /** At start: on again when the show was restarted with it on; otherwise off, and remembered as off. */
  restore(restarted) {
    return this.set(restarted && this.store?.data.phoneOn === true);
  }

  #remember() {
    if (!this.store || (this.store.data.phoneOn === true) === this.on) return;
    this.store.data.phoneOn = this.on;
    this.store.save();
  }

  async #enable() {
    if (this.server) return;
    this.error = null;
    const ip = await this.findAddress();
    if (!ip) {
      this.error = 'No home network address found. Connect this PC to Wi-Fi or Ethernet.';
      return;
    }
    this.access.enable();
    const server = this.makeServer(ip);
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(this.port(), ip, resolve);
      });
    } catch (err) {
      this.access.disable();
      this.error = `Phone access could not start: ${err.code ?? err.message}`;
      return;
    }
    server.on('error', (err) => this.log(`phone listener: ${err.message}`));
    this.server = server;
    this.url = `http://${ip}:${this.port()}`;
  }

  async #disable() {
    if (!this.server && !this.url) return;
    this.access.disable();
    this.url = null;
    const server = this.server;
    this.server = null;
    this.onOff();
    if (!server) return;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
