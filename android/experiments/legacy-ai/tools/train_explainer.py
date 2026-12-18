"""Train and verify NetScope's bounded bilingual next-word generator.
Use the same Python environment as train_behavior.py. No user data.
"""
import os
os.environ["OPENBLAS_NUM_THREADS"] = "1"
import hashlib
from pathlib import Path
import numpy as np
from train_behavior import export


def example(code):
    up, down, flows, idle, en, mobile = (code & (1 << i) for i in range(6))
    if idle:
        uk = "Коли пристрій неактивний, програма може надсилати резервні копії за розкладом."
        us = "Scheduled backups can upload files while the device is inactive."
    elif up and down:
        uk = "Одночасне надсилання й отримання даних можливе під час синхронізації файлів між пристроями."
        us = "Syncing files across devices can increase both uploads and downloads."
    elif up:
        uk = "Таке зростання можливе, коли програма завантажує нові фото або документи у хмару."
        us = "Uploading new photos or documents to cloud storage could explain this increase."
    elif down:
        uk = "Програма могла отримати оновлення або зберегти медіафайли для перегляду офлайн."
        us = "The app may have downloaded an update or saved media for offline use."
    else:
        uk = "Короткі розриви зв’язку можуть змушувати програму знову відкривати з’єднання."
        us = "Brief interruptions can cause an app to open new connections repeatedly."
    if flows and (up or down or idle):
        uk += " Кількість потоків також могла зрости через паралельні запити."
        us += " Parallel requests could also explain the extra connections."
    if mobile and (up or down or idle):
        uk += " Перевірте в налаштуваннях програми, чи дозволені такі передачі через мобільну мережу."
        us += " Check whether the app allows these transfers over mobile data."
    elif idle:
        uk += " Зіставте час події з розкладом резервного копіювання."
        us += " Compare the event time with your backup schedule."
    elif up:
        uk += " Перевірте час останньої синхронізації у програмі."
        us += " Check when the app last synced."
    elif down:
        uk += " Перегляньте список останніх завантажень у програмі."
        us += " Review recent downloads in the app."
    elif mobile:
        uk += " Пригадайте, чи змінювалося покриття мобільної мережі в цей час."
        us += " Check whether mobile coverage changed around that time."
    else:
        uk += " Зіставте час події з перебоями зв’язку та записами журналу."
        us += " Compare the event time with network interruptions and journal entries."
    return us if en else uk


cases = {i: example(i) for i in range(64) if i & 15}
vocab = ['<stop>'] + sorted({word for text in cases.values() for word in text.split()})
size = len(vocab)


def features(code, history):
    x = np.zeros(6 + 2 * size, dtype=np.float32)
    x[:6] = [1 if code & (1 << i) else -1 for i in range(6)]
    x[6 + history[-1]] = 2
    x[6 + size + history[-2]] = 2
    return x


def train():
    rows, targets = [], []
    for code, text in cases.items():
        history = [0, 0]
        for word in text.split() + ['<stop>']:
            rows.append(features(code, history))
            targets.append(vocab.index(word))
            history.append(targets[-1])
    x = np.stack(rows)
    y = np.array(targets)
    rng = np.random.default_rng(160)
    w = rng.normal(0, .1, (80, x.shape[1])).astype('f')
    a = np.full(80, .1, dtype='f')
    v = rng.normal(0, .1, (size, 80)).astype('f')
    b = np.zeros(size, dtype='f')
    params = [w, a, v, b]
    m, s = [[np.zeros_like(p) for p in params] for _ in range(2)]
    for step in range(1, 1001):
        h = np.maximum(x @ w.T + a, 0)
        logits = h @ v.T + b
        p = np.exp(logits - logits.max(axis=1, keepdims=True))
        p /= p.sum(axis=1, keepdims=True)
        confidence = p[np.arange(len(y)), y].min()
        if confidence > .99:
            print('Steps', step, 'min next-word confidence on training corpus', confidence)
            break
        p[np.arange(len(y)), y] -= 1
        p /= len(y)
        dh = (p @ v) * (h > 0)
        for i, g in enumerate([dh.T @ x, dh.sum(0), p.T @ h, p.sum(0)]):
            m[i] = .9*m[i] + .1*g
            s[i] = .999*s[i] + .001*g*g
            params[i] -= .012*(m[i]/(1-.9**step))/(np.sqrt(s[i]/(1-.999**step))+1e-8)
    for code, text in cases.items():
        history = [0, 0]
        for _ in range(64):
            token = int(np.argmax(v @ np.maximum(w @ features(code, history) + a, 0) + b))
            if not token:
                break
            history.append(token)
        assert ' '.join(vocab[t] for t in history[2:]) == text
    return params


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
    weights = train()
    model = export(weights, 'explain_v1', 'NetScope bilingual next word v1')
    (root/'explain_v1.tflite').write_bytes(model)
    (root/'explain_v1.vocab').write_bytes(('\n'.join(vocab)+'\n').encode())
    checks = [hashlib.sha256(cases[i].encode()).hexdigest() if i in cases else '-' for i in range(64)]
    (root/'explain_v1.sha256').write_bytes(('\n'.join(checks)+'\n').encode())
    print(len(model), 'bytes,', len(vocab), 'tokens,', len(cases), 'verified input combinations')
