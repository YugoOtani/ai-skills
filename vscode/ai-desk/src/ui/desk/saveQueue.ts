/** 一度に1つずつ保存する。続けて保存したとき、先の書き換えを消さないように */

export class SaveQueue {
  private last: Promise<unknown> = Promise.resolve();

  /** 前の保存が失敗していても、次は始める */
  run<T>(save: () => Promise<T>): Promise<T> {
    const saving = this.last.then(save);
    this.last = saving.catch(() => undefined);
    return saving;
  }
}
