(function (root) {
  'use strict';

  const GUARD_COLORS = { patrol: '#b9a8c7', investigate: '#edbd76', search: '#ed9a76', chase: '#f4826f' };

  function create({ onPause, onChange, onJump, onRestart }) {
    const dialog = document.getElementById('developer-panel');
    const location = document.getElementById('developer-location');
    const floorForm = document.getElementById('developer-floor');
    const floorSelect = document.getElementById('developer-floor-number');
    const options = [...dialog.querySelectorAll('input[type="checkbox"]')];
    const map = document.getElementById('developer-map');
    const canvas = map.querySelector('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    const base = document.createElement('canvas');
    base.width = canvas.width;
    base.height = canvas.height;
    const baseContext = base.getContext('2d', { alpha: false });
    let game;
    let cachedFloor;
    let mapPose;

    function close() {
      dialog.close();
      onPause(false);
    }

    function toggle(currentGame, seed) {
      if (dialog.open) {
        close();
        return;
      }
      game = currentGame;
      const { area, floor, dev } = game;
      const inDorm = area === 'boys' || area === 'girls';
      const place = inDorm ? `${area === 'girls' ? '여자' : '남자'} 기숙사 ${floor.number}층` :
        area === 'study' ? '???' : '비밀 통로';
      location.textContent = `${place} · 시드 ${seed}`;
      for (const option of options) option.checked = dev[option.name];
      floorForm.hidden = !inDorm;
      floorSelect.value = floor.number;
      dialog.showModal();
      onPause(true);
    }

    dialog.addEventListener('change', ({ target }) => {
      if (!options.includes(target)) return;
      game.dev[target.name] = target.checked;
      onChange();
    });
    floorForm.addEventListener('submit', event => {
      event.preventDefault();
      const floor = Number(floorSelect.value);
      close();
      onJump(floor);
    });
    document.getElementById('developer-close').addEventListener('click', close);
    document.getElementById('developer-restart').addEventListener('click', () => {
      close();
      onRestart();
    });
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      close();
    });

    function drawBase(floor) {
      const { width, height } = floor;
      const scale = Math.min((base.width - 10) / width, (base.height - 10) / height);
      const left = (base.width - width * scale) / 2;
      const top = (base.height - height * scale) / 2;
      mapPose = { scale, left, top };
      cachedFloor = floor;

      baseContext.setTransform(1, 0, 0, 1, 0, 0);
      baseContext.fillStyle = '#101718';
      baseContext.fillRect(0, 0, base.width, base.height);
      baseContext.setTransform(scale, 0, 0, scale, left, top);
      const tiles = floor.openTiles ?? floor.tiles;
      for (let tile = 0; tile < tiles.length; tile += 1) {
        if (tiles[tile] === 1) continue;
        baseContext.fillStyle = tiles[tile] === 2 ? '#292d2a' :
          floor.roomsByTile[tile] >= 0 ? '#52544b' : '#394645';
        baseContext.fillRect(tile % width, Math.floor(tile / width), 1.01, 1.01);
      }

      baseContext.beginPath();
      for (const [tile, links] of floor.patrolLinks ?? []) {
        for (const neighbor of links) {
          if (neighbor <= tile) continue;
          baseContext.moveTo(tile % width + 0.5, Math.floor(tile / width) + 0.5);
          baseContext.lineTo(neighbor % width + 0.5, Math.floor(neighbor / width) + 0.5);
        }
      }
      baseContext.strokeStyle = '#75ad9f';
      baseContext.lineWidth = 0.26;
      baseContext.stroke();
    }

    function drawMap({ area, floor, dev, player, lastNoise, time }) {
      map.hidden = !dev.overlay || area === 'study';
      if (map.hidden) return;
      if (cachedFloor !== floor) drawBase(floor);
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.drawImage(base, 0, 0);
      const { scale, left, top } = mapPose;
      context.setTransform(scale, 0, 0, scale, left, top);

      if (lastNoise && time < lastNoise.until && lastNoise.costs.length === floor.tiles.length) {
        const { reached, x, y } = lastNoise;
        context.fillStyle = '#e2ad533d';
        for (const tile of reached) {
          context.fillRect(tile % floor.width, Math.floor(tile / floor.width), 1, 1);
        }
        context.fillStyle = '#ffe1a0';
        context.fillRect(x - 0.35, y - 0.35, 0.7, 0.7);
      }

      for (const door of floor.doors ?? []) {
        context.fillStyle = door.open ? '#96c1b2' : '#e18a73';
        const horizontal = door.orientation === 'horizontal';
        const width = horizontal ? 1.65 : 0.28;
        const height = horizontal ? 0.28 : 1.65;
        context.fillRect(door.x - width / 2, door.y - height / 2, width, height);
      }

      for (const camera of floor.cameras) {
        context.fillStyle = '#9ad1eb';
        context.fillRect(camera.x - 0.33, camera.y - 0.33, 0.66, 0.66);
      }
      for (const guard of floor.guards) {
        context.fillStyle = GUARD_COLORS[guard.mode];
        context.fillRect(guard.x - 0.45, guard.y - 0.45, 0.9, 0.9);
      }
      context.fillStyle = '#f9efe0';
      context.beginPath();
      context.arc(player.x, player.y, 0.6, 0, 2 * Math.PI);
      context.fill();
    }

    return { toggle, drawMap, get open() { return dialog.open; } };
  }

  root.DormDev = { create };
})(globalThis);
