// Where covers come from, changed from Setup or from the services list, and saved.

export function setCoverSource(covers, store, source) {
  covers.source = source;
  if (!store?.data) return;
  store.data.coverSource = source;
  if (source !== 'player') store.data.coverOnline = source; // what Start goes back to
  store.save();
}
