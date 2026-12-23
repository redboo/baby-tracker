# 🍼 Малыши — трекер кормлений для всей семьи

[![Release](https://img.shields.io/github/v/release/redboo/baby-tracker?label=version&color=22c55e)](https://github.com/redboo/baby-tracker/releases)
[![Live Demo](https://img.shields.io/badge/demo-online-22c55e)](https://redboo.github.io/baby-tracker/)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)
[![Angular](https://img.shields.io/badge/Angular-22-dd0031?logo=angular&logoColor=white)](https://angular.dev)

Простой и быстрый трекер кормлений (PWA), созданный для родителей, бабушек и нянь. Работает прямо из браузера как полноценное приложение, синхронизируется в реальном времени и бережёт глаза во время ночных кормлений.

🔗 **Открыть приложение:** [redboo.github.io/baby-tracker](https://redboo.github.io/baby-tracker)

<p align="center">
  <img src="./docs/demo.gif" alt="Демо работы трекера кормлений" width="300" />
</p>

---

## 📸 Интерфейс

| Главный экран | Шторка выбора объёма |
| :---: | :---: |
| <img src="./docs/screen-main.webp" alt="Главный экран с карточками малышей" width="260" /> | <img src="./docs/screen-sheet.webp" alt="Шторка быстрого ввода объёма" width="260" /> |

| Ночной режим | История за 24 часа |
| :---: | :---: |
| <img src="./docs/screen-night.webp" alt="Ночной режим с тёплым красным светом" width="260" /> | <img src="./docs/screen-history.webp" alt="История кормлений за 24 часа" width="260" /> |

---

## ✨ Какую боль решает

- **Запись в 1 нажатие ночью** — на карточке каждого малыша сразу видна кнопка с его привычной порцией (например, `+ 135 мл`). Если нажали случайно — есть 5 секунд на отмену в один клик.
- **Синхронизация всей семьи** — мама, папа и бабушка видят, кто, когда и сколько покормил малыша, без лишних сообщений в мессенджерах.
- **От 1 до 5 малышей** — подходит как для одного ребёнка, так и для двойни или тройни. У каждого малыша свой цвет, настраиваемый порядок карточек (drag-and-drop) и персональные подсказки объёма из его истории.
- **3 темы оформления** — светлая, тёмная и специальный **ночной режим** с тёплым красным светом, который не слепит в темноте и не сбивает сон.
- **История за 24 часа** — общий объём за сутки по каждому малышу, быстрое редактирование записей и перенос остатка.
- **Быстрый доступ и шеринг** — приглашение близких в семейную базу, QR-код приложения и встроенная подсказка по установке на телефон.

---

## 📱 Как установить на телефон

### iPhone (Safari)

1. Откройте [redboo.github.io/baby-tracker](https://redboo.github.io/baby-tracker) в браузере **Safari**.
2. Нажмите кнопку **«Поделиться»** (квадрат со стрелкой вверх внизу экрана).
3. Выберите **«На экран „Домой“»** → **«Добавить»**.

### Android (Chrome)

1. Откройте [redboo.github.io/baby-tracker](https://redboo.github.io/baby-tracker) в **Chrome**.
2. Нажмите на меню **⋮** в правом верхнем углу.
3. Выберите **«Добавить на гл. экран»** или **«Установить приложение»**.

---

## 🛠 Технологии и запуск локально

- **Frontend:** Angular 22 (Standalone Components, Signals, OnPush), Angular CDK (Drag & Drop), кастомный UI на SCSS и инлайн-SVG
- **Backend & Realtime:** [Firebase](https://google.com) (Cloud Firestore с офлайн-кэшем IndexedDB, Google Authentication и мгновенная синхронизация через `onSnapshot`)
- **PWA & CI:** Angular Service Worker (`ngsw`), GitHub Pages + GitHub Actions Auto-Releases

```bash
npm install
npm start
```

---

## 🤝 Участие и обратная связь

Проект развивается открыто: любая идея от родителей или улучшение от разработчиков приветствуются.

- Нашли ошибку или есть предложение? Создайте [Issue](https://github.com/redboo/baby-tracker/issues/new) или напишите автору: [vk.ru/redboodha](https://vk.ru/redboodha)
- Хотите улучшить код? Присылайте небольшой атомарный Pull Request, решающий конкретную проблему.

---

## 📄 Лицензия

Распространяется под свободной лицензией **GNU General Public License v3.0 (GPL-3.0)** — подробнее в файле [LICENSE](./LICENSE). Код проекта всегда остаётся открытым для сообщества и родителей.
