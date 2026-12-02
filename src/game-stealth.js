(function (root) {
  'use strict';

  const map = typeof module === 'object' && module.exports ? require('./game-map.js') : root.DormMap;
  const { WIDTH, WALL, tileAt, tileCenter, walkableTiles } = map;
  const CLOSED_DOOR = 3;
  const DOOR_REACH = 1.25;
  const DOOR_OPEN_TIME = 2;
  const HEARING_RANGE = { sprint: 7, 'door-open': 8 };
  const CLOSED_DOOR_COST = 3;
  const SPRINT_STRIDE = 1.1;
  const SPRINT_COOLDOWN = 0.18;
  const RETARGET_DELAY = 0.45;

  function isWall(tiles, x, y, width = WIDTH) {
    return map.isWall(tiles, x, y, width) || tiles[tileAt(x, y, width)] === CLOSED_DOOR;
  }

  function isSolid(tiles, x, y, width = WIDTH) {
    return map.isSolid(tiles, x, y, width) || tiles[tileAt(x, y, width)] === CLOSED_DOOR;
  }

  function initializeDoors(floor) {
    floor.openTiles = floor.tiles.slice();
    floor.doorRevision = 0;
    floor.doorByTile = new Map();
    floor.doors = floor.rooms.map(({ id, entrance: { wall, hall, inside } }) => {
      const [a, b] = wall.map(tile => tileCenter(tile, floor.width));
      const door = {
        id, roomId: id, tiles: wall, hall, inside, open: false, closeAt: null,
        x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
        orientation: a.y === b.y ? 'horizontal' : 'vertical',
      };
      for (const tile of wall) {
        floor.tiles[tile] = CLOSED_DOOR;
        floor.doorByTile.set(tile, door);
      }
      return door;
    });
  }

  function doorDistance(floor, actor, door, castRay) {
    const { tiles, width } = floor;
    const blocked = (tiles, x, y, width) =>
      floor.doorByTile.get(tileAt(x, y, width)) !== door && isSolid(tiles, x, y, width);
    let closest = Infinity;
    for (const threshold of door.tiles) {
      const point = tileCenter(threshold, width);
      const dx = point.x - actor.x;
      const dy = point.y - actor.y;
      const length = Math.hypot(dx, dy);
      if (length > DOOR_REACH || length >= closest) continue;
      if (length === 0 || castRay(tiles, actor.x, actor.y, dx / length, dy / length,
        length, blocked, width) >= length - 1e-9) closest = length;
    }
    return closest;
  }

  function nearbyDoor({ floor, player }, castRay) {
    let nearest = null;
    let closest = Infinity;
    for (const door of floor.doors ?? []) {
      const distance = doorDistance(floor, player, door, castRay);
      if (distance >= closest) continue;
      nearest = door;
      closest = distance;
    }
    return nearest;
  }

  function overlapsDoor(floor, door, actor, radius) {
    return door.tiles.some(tile => {
      const { x, y } = tileCenter(tile, floor.width);
      const dx = Math.max(0, Math.abs(actor.x - x) - 0.5);
      const dy = Math.max(0, Math.abs(actor.y - y) - 0.5);
      return dx * dx + dy * dy < radius * radius;
    });
  }

  function setDoor(game, door, open, source = 'player') {
    if (door.open === open) return;
    const { floor } = game;
    for (const tile of door.tiles) floor.tiles[tile] = open ? 0 : CLOSED_DOOR;
    door.open = open;
    door.closeAt = open ? game.time + DOOR_OPEN_TIME : null;
    floor.doorRevision += 1;
    game.events.push({ type: open ? 'door-open' : 'door-close', x: door.x, y: door.y, source });
  }

  function doorwayOccupied({ floor, player }, door, playerRadius, guardRadius) {
    return overlapsDoor(floor, door, player, playerRadius) ||
      floor.guards.some(guard => overlapsDoor(floor, door, guard, guardRadius));
  }

  function toggleDoor(game, door, playerRadius, guardRadius) {
    if (door.open && doorwayOccupied(game, door, playerRadius, guardRadius)) return;
    setDoor(game, door, !door.open);
  }

  function closeOverdueDoors(game, playerRadius, guardRadius) {
    for (const door of game.floor.doors ?? []) {
      if (door.open && game.time >= door.closeAt && !doorwayOccupied(game, door, playerRadius, guardRadius)) {
        setDoor(game, door, false, 'auto');
      }
    }
  }

  function updateSprintSound(game, distance) {
    if (!game.player.sprinting) {
      game.sprintDistance = null;
      return;
    }
    game.sprintDistance = (game.sprintDistance ?? SPRINT_STRIDE) + distance;
    if (game.sprintDistance < SPRINT_STRIDE || game.time < game.nextSprintSoundAt) return;
    game.sprintDistance = 0;
    game.nextSprintSoundAt = game.time + SPRINT_COOLDOWN;
    const { player: { x, y }, floor } = game;
    const onWood = floor.kind === 'study' || floor.roomsByTile[tileAt(x, y, floor.width)] >= 0;
    game.events.push({ type: 'sprint', x, y, onWood, source: 'player' });
  }

  function soundCosts(floor, x, y, range) {
    const { tiles, width, doorByTile } = floor;
    const costs = new Float32Array(tiles.length).fill(Infinity);
    const buckets = Array.from({ length: range + 1 }, () => []);
    const reached = [];
    const start = tileAt(x, y, width);
    const steps = [-width, 1, width, -1];
    costs[start] = 0;
    buckets[0].push(start);
    for (let cost = 0; cost <= range; cost += 1) {
      for (const tile of buckets[cost]) {
        if (cost !== costs[tile]) continue;
        reached.push(tile);
        for (const step of steps) {
          const next = tile + step;
          if (tiles[next] === WALL || tiles[next] === undefined) continue;
          const muffled = tiles[next] === CLOSED_DOOR && doorByTile.get(next) !== doorByTile.get(tile);
          const distance = cost + 1 + (muffled ? CLOSED_DOOR_COST : 0);
          if (distance > range || distance >= costs[next]) continue;
          costs[next] = distance;
          buckets[distance].push(next);
        }
      }
    }
    return { costs, reached };
  }

  function investigationPath(floor, guard, noise) {
    const { tiles, width } = floor;
    const start = tileAt(guard.x, guard.y, width);
    const origin = tileAt(noise.x, noise.y, width);
    const { distance, previous } = walkableTiles(tiles, start, origin, width);
    // If a closed door obstructs the source, inspect the closest reachable point on its hall side.
    let target = start;
    for (const tile of noise.reached) {
      if (distance[tile] < 0) continue;
      if (noise.costs[tile] < noise.costs[target] ||
        (noise.costs[tile] === noise.costs[target] && distance[tile] < distance[target])) target = tile;
    }
    return { target, previous, distance: distance[target] };
  }

  function investigationDoor(floor, noise) {
    const tile = tileAt(noise.x, noise.y, floor.width);
    const door = floor.doorByTile.get(tile) ?? floor.doors[floor.roomsByTile[tile]] ??
      floor.doors.find(door => door.hall.includes(tile));
    return door && door.roomId !== floor.homeRoomId ? door : null;
  }

  function hearPlayer(game, onInvestigation) {
    const { floor, events, time } = game;
    for (const event of events) {
      const range = HEARING_RANGE[event.type];
      if (!range || event.source !== 'player') continue;
      const sourceTile = tileAt(event.x, event.y, floor.width);
      if (floor.homeRoomId !== null && floor.roomsByTile[sourceTile] === floor.homeRoomId) continue;
      const noise = { ...event, range, ...soundCosts(floor, event.x, event.y, range), until: time + 0.8 };
      game.lastNoise = noise;
      if (game.dev.disableThreats) continue;
      for (const guard of floor.guards) {
        if ((guard.mode !== 'patrol' && guard.mode !== 'investigate') || guard.stunnedUntil > time ||
          noise.costs[tileAt(guard.x, guard.y, floor.width)] > range) continue;
        const previous = guard.investigation;
        if (previous && time - previous.heardAt < RETARGET_DELAY && range <= previous.noise.range) continue;
        onInvestigation(floor, guard, noise, time);
      }
    }
  }

  const stealth = {
    isWall, isSolid, initializeDoors, nearbyDoor, doorDistance, toggleDoor, setDoor, closeOverdueDoors,
    updateSprintSound, investigationDoor, investigationPath, hearPlayer,
  };
  if (typeof module === 'object' && module.exports) module.exports = stealth;
  else root.DormStealth = stealth;
})(globalThis);
