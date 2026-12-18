/** Opens and closes the phone (LAN) listener and owns its PIN. */
export class Phone {
  constructor({ access, port, makeServer, findAddress, onOff, log = () => {} }) {
    this.access = access;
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
    return { on: this.on, url: this.url, pin: this.access.pin, ...(this.error && { error: this.error }) };
  }

  set(on) {
    this.queue = this.queue.then(() => (on ? this.#enable() : this.#disable()));
    return this.queue;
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
