/** 一度に1つずつ保存する。続けて保存したとき、先の書き換えを消さないように */

export class SaveQueue {
  private last: Promise<unknown> = Promise.resolve();

  /** 前の保存が失敗していても、次は始める */
  run<T>(save: () => Promise<T>): Promise<T> {
    // 前の保存が終わってから、新しい保存を始める
    const saving = this.last.then(save);

    // この保存が失敗しても、次の保存を始められるようにする
    this.last = saving.catch(() => undefined);
    return saving;
  }
}
