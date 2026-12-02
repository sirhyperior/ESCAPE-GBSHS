(function (root) {
  'use strict';

  const { isWall, tileAt, tileCenter } = root.DormEscape;
  const assetBase = new URL('assets/art/', document.baseURI);
  const faces = ['tile', 'wood', 'concrete', 'plaster'];
  const props = ['bunk', 'sofa', 'wardrobe', 'table', 'plant', 'seat', 'rug', 'door',
    'locker', 'shelf', 'desk', 'suitcase', 'duffel', 'books', 'shoes', 'student', 'guard'];
  const images = new Map();
  const ready = Promise.all([...faces, ...props].map(name => {
    const image = new Image();
    const filename = name + (faces.includes(name) ? '.jpg' : '.png');
    return new Promise(resolve => {
      image.onload = () => {
        images.set(name, image);
        resolve();
      };
      image.onerror = resolve;
      image.src = new URL(filename, assetBase).href;
    });
  }));

  const FLOOR_TONES = { tile: '#5a625e', wood: '#514841', concrete: '#444b48' };
  const PROP_SIZES = {
    bunk: [0.93, 0.87], wardrobe: [0.95, 0.77], desk: [0.94, 0.87], sofa: [0.94, 0.90],
    table: [0.91, 0.86], rug: [0.97, 0.93], plant: [0.51, 0.56], seat: [0.73, 0.76],
    suitcase: [0.53, 0.56], duffel: [0.70, 0.62], books: [0.58, 0.56], shoes: [0.54, 0.48],
  };

  function paintTile(context, x, y, surface = 'tile') {
    const name = surface === true ? 'wood' : surface || 'tile';
    context.fillStyle = FLOOR_TONES[name];
    context.fillRect(x, y, 1, 1);
    const texture = images.get(name);
    if (texture) {
      const span = name === 'wood' ? 4 : 3;
      const grain = texture.width / span;
      const tx = ((x % span + span) % span) * grain;
      const ty = ((y % span + span) % span) * grain;
      context.drawImage(texture, tx, ty, grain, grain, x, y, 1, 1);
    }
    if (name === 'tile') {
      context.fillStyle = '#2024213a';
      context.fillRect(x, y, 1, 0.018);
      context.fillRect(x, y, 0.018, 1);
    }
  }

  function paintWall(context, x, y, side, corridor, fixture) {
    context.save();
    context.translate(x + 0.5, y + 0.5);
    context.rotate(side * Math.PI / 2);
    context.fillStyle = '#080f0c89';
    context.fillRect(-0.5, -0.5, 1, 0.23);
    const plaster = images.get('plaster');
    if (plaster) {
      const strip = (x * 43 + y * 29) % 383;
      context.drawImage(plaster, strip, 146, 128, 30, -0.5, -0.5, 1, 0.13);
    } else {
      context.fillStyle = '#69726a';
      context.fillRect(-0.5, -0.5, 1, 0.13);
    }
    context.fillStyle = corridor ? '#466054ae' : '#665a4690';
    context.fillRect(-0.5, -0.47, 1, 0.10);
    context.fillStyle = '#182421b8';
    context.fillRect(-0.5, -0.38, 1, 0.055);
    context.fillStyle = '#c1c6a45a';
    context.fillRect(-0.5, -0.38, 1, 0.016);

    if (fixture) {
      const cabinet = images.get(fixture);
      if (cabinet) context.drawImage(cabinet, -0.40, -0.5, 0.80, 0.26);
    }
    context.restore();
  }

  function paintFloor(context, floor) {
    const { tiles, width, height } = floor;
    const sides = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        if (isWall(tiles, x, y, width)) continue;
        const tile = tileAt(x, y, width);
        const corridor = floor.roomsByTile[tile] === -1;
        const room = floor.rooms[floor.roomsByTile[tile]];
        const surface = floor.kind === 'passage' ? 'concrete' : corridor || room?.lounge ? 'tile' : 'wood';
        paintTile(context, x, y, surface);
        for (let side = 0; side < sides.length; side += 1) {
          const [dx, dy] = sides[side];
          if (!isWall(tiles, x + dx, y + dy, width)) continue;
          const hash = (x * 13 + y * 29 + side * 3) % 37;
          const fixture = corridor && !floor.doorways[tile] && floor.kind !== 'passage'
            ? hash === 0 ? 'locker' : hash === 8 ? 'shelf' : null
            : null;
          paintWall(context, x, y, side, corridor, fixture);
        }
        if (floor.doorways[tile]) {
          context.fillStyle = '#4e4c3f';
          if (floor.doorways[tile] === 2) context.fillRect(x, y + 0.43, 1, 0.14);
          else context.fillRect(x + 0.43, y, 0.14, 1);
        }
      }
    }
  }

  function paintFurniture(context, object) {
    const { kind, x, y, width, height, fabric, solid } = object;
    const image = images.get(kind);
    const length = Math.max(width, height);
    const [scaleX, scaleY] = PROP_SIZES[kind] ?? [0.75, 0.76];
    const maxWidth = length * scaleX;
    const maxHeight = scaleY;
    context.save();
    context.translate(x + width / 2, y + height / 2);
    if (height > width) context.rotate(Math.PI / 2);

    if (solid || kind === 'shoes') {
      context.fillStyle = '#070c0aa1';
      context.beginPath();
      context.ellipse(0.045, 0.09, maxWidth * 0.50, maxHeight * 0.47, 0, 0, 2 * Math.PI);
      context.fill();
    }
    if (image) {
      const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
      const drawWidth = image.width * scale;
      const drawHeight = image.height * scale;
      context.drawImage(image, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
    } else {
      context.fillStyle = fabric || '#6b6253';
      context.fillRect(-maxWidth / 2, -maxHeight / 2, maxWidth, maxHeight);
    }
    context.restore();
  }

  function labelRoom(context, floor, room, x, y) {
    if (!room) return;
    const home = room.id === floor.homeRoomId;
    const label = home ? '내 방' : room.lounge ? '휴게실' : '' + (floor.number * 100 + room.number);
    context.font = 'bold 0.255px "Malgun Gothic", sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = home ? '#28463e' : '#282e2a';
    context.fillRect(x - 0.39, y - 0.14, 0.78, 0.28);
    context.fillStyle = home ? '#e1efdb' : '#e2dfcb';
    context.fillText(label, x, y + 0.01, 0.72);
  }

  function paintRoomSigns(context, floor) {
    if (floor.doors?.length) return;
    for (const room of floor.rooms) {
      const [a, b] = room.entrance.wall.map(tile => tileCenter(tile, floor.width));
      labelRoom(context, floor, room, (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
  }

  function drawDoor(context, floor, door) {
    const { x, y, orientation, inside, open, roomId } = door;
    const horizontal = orientation === 'horizontal';
    const roomCenter = tileCenter(inside[0], floor.width);
    const inward = horizontal ? Math.sign(roomCenter.y - y) : -Math.sign(roomCenter.x - x);
    const image = images.get('door');
    context.save();
    context.translate(x, y);
    if (!horizontal) context.rotate(Math.PI / 2);
    context.fillStyle = '#292b25';
    context.fillRect(-0.99, -0.13, 1.98, 0.26);
    context.fillStyle = '#b3a28a';
    context.fillRect(-0.99, -0.145, 0.12, 0.29);
    context.fillRect(0.87, -0.145, 0.12, 0.29);
    if (open) {
      context.fillStyle = '#88765e';
      context.fillRect(-0.88, -0.03, 1.76, 0.06);
      context.translate(-0.89, 0);
      context.rotate(inward * Math.PI / 2);
    }
    const left = open ? 0 : -0.87;
    const span = open ? 0.86 : 1.74;
    context.fillStyle = '#7a6853';
    context.fillRect(left, -0.15, span, 0.29);
    if (image) context.drawImage(image, left, -0.15, span, 0.29);
    context.fillStyle = '#11181069';
    context.fillRect(left, 0.085, span, 0.065);
    context.fillStyle = '#cab88c';
    context.fillRect(left + span * 0.81, -0.03, 0.075, 0.055);
    context.restore();
    labelRoom(context, floor, floor.rooms[roomId], x, y);
  }

  function drawActor(context, actor, radius, lamp, { guard = false, stride = 0, phase, running = false, outline } = {}) {
    context.save();
    context.translate(actor.x, actor.y);
    context.rotate(actor.angle - Math.PI / 2);
    const width = radius * 3.6;
    const sprite = images.get(guard ? 'guard' : 'student');
    const moving = Number.isFinite(phase) || Math.abs(stride) > 0.001;
    const gait = Number.isFinite(phase) ? ((phase % 1) + 1) % 1 : (0.48 + stride * 4.3);
    const frame = moving ? (running ? 7 : 1) + Math.max(0, Math.min(5, Math.floor(6 * gait))) : 0;
    context.fillStyle = '#060807ac';
    context.beginPath();
    context.ellipse(0.048, 0.05, radius * 0.89, radius * 1.20, 0, 0, Math.PI * 2);
    context.fill();
    if (sprite) {
      const cell = sprite.height;
      context.drawImage(sprite, frame * cell, 0, cell, cell, -width / 2, -width / 2, width, width);
    } else {
      context.fillStyle = guard ? '#4b4b46' : '#69786c';
      context.fillRect(-radius * 0.63, -radius * 0.8, radius * 1.26, radius * 1.65);
    }
    context.fillStyle = '#252a27';
    context.fillRect(-radius * 0.68, radius * 0.09, radius * 0.25, radius * 0.45);
    context.fillStyle = lamp;
    context.fillRect(-radius * 0.68, radius * 0.43, radius * 0.25, radius * 0.12);
    if (outline) {
      context.strokeStyle = outline;
      context.lineWidth = radius * 0.084;
      context.beginPath();
      context.ellipse(0, 0, radius * 1.19, radius * 1.27, 0, 0, Math.PI * 2);
      context.stroke();
    }
    context.restore();
  }

  root.DormArt = { ready, paintTile, paintFloor, paintFurniture, paintRoomSigns, drawDoor, drawActor };
})(globalThis);

