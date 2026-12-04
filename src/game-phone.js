(function (root) {
  'use strict';

  const NOTIFICATION_TIME = 5;

  function create() {
    const panel = document.getElementById('smartphone');
    const empty = document.getElementById('smartphone-empty');
    const inbox = document.getElementById('smartphone-inbox');
    const roomList = document.getElementById('smartphone-rooms');
    const roomName = document.getElementById('smartphone-room-name');
    const transcript = document.getElementById('smartphone-messages');
    const keys = document.getElementById('smartphone-keys');
    const notification = document.getElementById('smartphone-notification');
    const notificationSender = notification.querySelector('strong');
    const notificationText = notification.querySelector('p');
    const rooms = new Map();
    let received = 0;
    let selected = null;
    let displayed = null;
    let displayedCount = 0;
    let notificationUntil = 0;

    function render() {
      const current = rooms.get(selected);
      empty.hidden = Boolean(current);
      inbox.hidden = !current;
      keys.hidden = rooms.size < 2;
      if (!current) return;

      current.read = current.messages.length;
      const rows = [];
      for (const [name, room] of rooms) {
        const row = document.createElement('li');
        row.textContent = name;
        if (room === current) row.setAttribute('aria-current', 'true');
        const unread = room.messages.length - room.read;
        if (unread > 0) {
          const badge = document.createElement('span');
          badge.className = 'smartphone-unread';
          badge.textContent = unread;
          badge.setAttribute('aria-label', `읽지 않은 메시지 ${unread}개`);
          row.append(badge);
        }
        rows.push(row);
      }
      roomList.replaceChildren(...rows);

      if (displayed !== current) {
        displayed = current;
        displayedCount = 0;
        roomName.textContent = selected;
        transcript.replaceChildren();
      }
      if (displayedCount === current.messages.length) return;
      for (const message of current.messages.slice(displayedCount)) {
        const row = document.createElement('li');
        const sender = document.createElement('span');
        const bubble = document.createElement('p');
        sender.textContent = message.sender;
        bubble.textContent = message.text;
        row.append(sender, bubble);
        transcript.append(row);
      }
      displayedCount = current.messages.length;
      transcript.scrollTop = transcript.scrollHeight;
    }

    function update(messages, time) {
      if (received < messages.length) {
        for (const message of messages.slice(received)) {
          if (!rooms.has(message.room)) rooms.set(message.room, { messages: [], read: 0 });
          rooms.get(message.room).messages.push(message);
        }
        received = messages.length;
        const latest = messages[received - 1];
        if (panel.hidden) {
          notificationSender.textContent = latest.room === latest.sender ? latest.sender : `${latest.room} · ${latest.sender}`;
          notificationText.textContent = latest.text;
          notificationUntil = time + NOTIFICATION_TIME;
        } else {
          selected ??= latest.room;
          render();
        }
      }
      const hidden = !panel.hidden || time >= notificationUntil;
      if (notification.hidden !== hidden) notification.hidden = hidden;
    }

    function suspend() {
      panel.hidden = true;
      notification.hidden = true;
    }

    function reset() {
      suspend();
      rooms.clear();
      selected = displayed = null;
      received = displayedCount = notificationUntil = 0;
      roomList.replaceChildren();
      transcript.replaceChildren();
    }

    function toggle(messages) {
      if (!panel.hidden) {
        suspend();
        return;
      }
      for (let index = received - 1; index >= 0; index -= 1) {
        const name = messages[index].room;
        const room = rooms.get(name);
        if (room.read === room.messages.length) continue;
        selected = name;
        break;
      }
      notificationUntil = 0;
      notification.hidden = true;
      panel.hidden = false;
      render();
    }

    function move(direction) {
      const names = [...rooms.keys()];
      const index = names.indexOf(selected) + direction;
      if (index < 0 || index >= names.length) return;
      selected = names[index];
      render();
    }

    return { update, reset, suspend, toggle, move, get open() { return !panel.hidden; } };
  }

  root.DormPhone = { create };
})(globalThis);
