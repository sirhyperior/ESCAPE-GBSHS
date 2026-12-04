(function (root) {
  'use strict';

  const map = typeof module === 'object' && module.exports ? require('./game-map.js') : root.DormMap;
  const items = typeof module === 'object' && module.exports ? require('./game-items.js') : root.DormItems;
  const stealth = typeof module === 'object' && module.exports ? require('./game-stealth.js') : root.DormStealth;
  const {
    WIDTH, HEIGHT, WALL, LAYOUTS, randomSource, choose, shuffle, tileAt, tileCenter,
    walkableTiles, createLayout, furnitureTiles, roomItemTiles, placeRoomItems, cameraMounts, createPassage, isStudyDesk,
  } = map;
  const { isWall, isSolid } = stealth;
  const MIN_ROUTE = 26;
  const MIN_GUARD_DISTANCE = 12;
  const GUARD_SPAWN_SPACING = 7;
  const STAIR_PATROL_CLEARANCE = 3;
  const FLOOR_GENERATION_ATTEMPTS = 24;
  const GUARD_COUNTS = [0, 4, 3, 3, 2, 1];
  const CAMERA_COUNTS = [0, 6, 4, 2, 0, 0];
  const PLAYER_RADIUS = 0.25;
  const GUARD_RADIUS = 0.24;
  const WALK_SPEED = 3;
  const EXHAUSTED_SPEED = 1.8;
  const RUN_SPEED = 5;
  const PATROL_SPEED = 2.35;
  const CHASE_SPEED = 3.7;
  const PATROL_TURN_SPEED = 4.2;
  const CHASE_TURN_SPEED = 6.5;
  const PATROL_SPACING = 2.5;
  const PURSUIT_SPACING = 0.8;
  const NOTICE_TIME = 0.75;
  const MAX_STAMINA = 4;
  const SNEAKER_STAMINA = 0.5;
  const RECOVERY_DELAY = 0.75;
  const SEARCH_TIME = 2.5;
  const ROOM_SEARCH_TIME = 4.5;
  const SPRINT_INVESTIGATION_BOOST = 1.2;
  const INVESTIGATION_DOOR_CHANCE = 0.7;
  const INVESTIGATION_PEEK_TIME = 0.75;
  const EPSILON = 1e-9;
  const ITEM_IDS = Object.keys(items).filter(id => id !== 'phone' && id !== 'key');
  const KEY_COUNT = 3;
  const PHONE_SPAWN_CHANCE = 0.14;
  const PHONE_BATTERY_LINE = '앗... 방전됐다';
  const DORM_CHAT = '기숙사 문의방';
  const SPRINT_MESSAGE_TIME = 3;
  const SPRINT_MESSAGES = [
    '뛰지 말아주세요ㅠ 시끄러워요',
    '밤시간에 복도에서 뛰는 행위는 자제해주세요.',
    '지금 복도에서 뛰는 분 누구인가요? 울려요...',
  ];
  const ITEM_REACH = { range: 1.25, halfAngle: Math.PI, blocked: isSolid };
  const CRUMB_SPACING = 0.75;
  const SHOT_DURATION = 0.38;
  const PLAYER_LIGHT = Object.freeze({ range: 5, halfAngle: 55 * Math.PI / 180 });
  const NIGHT_VISION_LIGHT = Object.freeze({ ...PLAYER_LIGHT, halfAngle: Math.PI });
  const PATROL_LIGHT = Object.freeze({ range: 6.5, halfAngle: 55 * Math.PI / 180, blocked: isSolid });
  const CHASE_LIGHT = Object.freeze({ range: 8.25, halfAngle: 70 * Math.PI / 180, blocked: isSolid });
  const CAMERA_SCAN = Object.freeze({ range: 3.8, halfAngle: Math.PI / 11, blocked: isSolid });
  const CAMERA_SWEEP = 0.57;
  const CAMERA_TURN_RATE = 2 * Math.PI / 6.8;

  function cameraAngle(camera, time) {
    return camera.heading + CAMERA_SWEEP * Math.sin(camera.phase + time * CAMERA_TURN_RATE);
  }

  function cameraSweepTiles(floor, camera) {
    const { tiles, width } = floor;
    // Each point between neighboring tile centers is at most half a tile from one of them.
    const margin = 0.5 + PLAYER_RADIUS;
    const reach = CAMERA_SCAN.range + margin;
    const swept = [];
    for (let y = Math.floor(camera.y - reach); y <= Math.floor(camera.y + reach); y += 1) {
      for (let x = Math.floor(camera.x - reach); x <= Math.floor(camera.x + reach); x += 1) {
        if (isSolid(tiles, x, y, width)) continue;
        const dx = x + 0.5 - camera.x;
        const dy = y + 0.5 - camera.y;
        const distance = Math.hypot(dx, dy);
        if (distance > reach) continue;
        const difference = Math.atan2(dy, dx) - camera.heading;
        const offset = Math.abs(Math.atan2(Math.sin(difference), Math.cos(difference)));
        if (distance <= margin || offset <= CAMERA_SWEEP + CAMERA_SCAN.halfAngle + Math.asin(margin / distance)) {
          swept.push(tileAt(x, y, width));
        }
      }
    }
    return swept;
  }

  function placeCameras(floor, random) {
    const count = CAMERA_COUNTS[floor.number] + (floor.area === 'girls' ? 4 : 0);
    if (!count) return [];
    const { tiles, width, spawnTile, transferTile, upTile, goalTile } = floor;
    const stairs = [upTile, goalTile].filter(tile => tile !== null).map(tile => tileCenter(tile, width));
    const open = tiles.slice();
    if (upTile !== null) open[upTile] = WALL;
    const cameras = [];
    for (const mount of shuffle(cameraMounts(floor), random)) {
      if (stairs.some(stair => Math.hypot(mount.x - stair.x, mount.y - stair.y) < 6)) continue;
      if (cameras.some(camera => Math.hypot(mount.x - camera.x, mount.y - camera.y) < 6)) continue;

      const swept = cameraSweepTiles(floor, mount).filter(tile => open[tile] === 0);
      for (const tile of swept) open[tile] = WALL;
      const { distance } = walkableTiles(open, goalTile, -1, width);
      if (distance[spawnTile] >= 0 && (transferTile === null || distance[transferTile] >= 0)) {
        cameras.push({ ...mount, phase: random() * 2 * Math.PI });
        if (cameras.length === count) break;
      } else {
        for (const tile of swept) open[tile] = 0;
      }
    }
    return cameras;
  }

  function corridorLinks(routes, stairTiles, width) {
    const stairs = stairTiles.map(tile => tileCenter(tile, width));
    const links = new Map();
    for (const route of routes) {
      let previous;
      for (const tile of route) {
        const { x, y } = tileCenter(tile, width);
        if (stairs.some(stair => Math.abs(x - stair.x) + Math.abs(y - stair.y) < STAIR_PATROL_CLEARANCE)) {
          previous = undefined;
          continue;
        }
        if (!links.has(tile)) links.set(tile, new Set());
        if (previous !== undefined) {
          links.get(previous).add(tile);
          links.get(tile).add(previous);
        }
        previous = tile;
      }
    }
    return links;
  }

  function stairLanding(main, tile) {
    return tile === main[0] ? main[1] : main.at(-2);
  }

  function doorwayLookouts(rooms, patrolLinks) {
    const lookouts = new Map();
    for (const { entrance } of rooms) {
      for (let index = 0; index < entrance.hall.length; index += 1) {
        const hall = entrance.hall[index];
        const inward = entrance.wall[index] - hall;
        const tile = patrolLinks.has(hall) ? hall : hall - inward;
        if (!patrolLinks.has(tile)) continue;
        if (!lookouts.has(tile)) lookouts.set(tile, []);
        lookouts.get(tile).push(entrance.inside[index]);
      }
    }
    return lookouts;
  }

  function hasConnectedPatrol(links) {
    if (!links.size) return false;
    const reached = new Set([links.keys().next().value]);
    for (const tile of reached) {
      const neighbors = links.get(tile);
      if (!neighbors.size) return false;
      for (const next of neighbors) reached.add(next);
    }
    return reached.size === links.size;
  }

  function hasStairApproaches(layout, start, stair, targets) {
    const { tiles, width, routes: [main, bypass] } = layout;
    const near = stair === main[0] ? 2 : -3;
    const mainCut = main.at(near);
    const bypassCut = bypass.at(near);
    if (Math.abs(mainCut - stair) !== 2 || Math.abs(bypassCut - stair) !== 2 * width) return false;
    for (const cut of [[mainCut - width, mainCut, mainCut + width], [bypassCut, bypassCut + 1]]) {
      const open = tiles.slice();
      for (const tile of cut) open[tile] = WALL;
      const { distance } = walkableTiles(open, start, -1, width);
      if (!targets.some(tile => distance[tile] !== -1)) return false;
    }
    return true;
  }

  function populateFloor(layout, number, seed, random, area) {
    const girls = area === 'girls';
    const { tiles, rooms, routes, width } = layout;
    const [main] = routes;
    const bedrooms = rooms.filter(room => !room.lounge);
    if (rooms.length < 6 || bedrooms.length < 2) return null;
    const ends = [main[0], main.at(-1)].map(tile => {
      const { distance } = walkableTiles(tiles, tile, -1, width);
      const farthest = Math.max(...bedrooms.map(room => distance[room.tile]));
      return { tile, distance, farthest };
    });
    let goal = choose(ends, random);
    let entry = ends.find(end => end !== goal);
    if (goal.farthest < MIN_ROUTE && entry.farthest > goal.farthest) {
      [goal, entry] = [entry, goal];
    }
    if (goal.farthest < MIN_ROUTE || rooms.some(room => goal.distance[room.tile] < 0)) return null;
    const starts = bedrooms.filter(room => goal.distance[room.tile] >= MIN_ROUTE);
    starts.sort((a, b) => entry.distance[a.tile] - entry.distance[b.tile]);
    const bedroomTile = choose(starts.slice(0, 2), random).tile;
    const goalTile = goal.tile;
    const goalTiles = [goalTile - width, goalTile, goalTile + width];
    const upTile = number === 5 ? null : entry.tile;
    const spawnTile = upTile === null ? bedroomTile : stairLanding(main, upTile);
    if (goal.distance[spawnTile] < MIN_ROUTE || goalTiles.some(tile => goal.distance[tile] < 0)) return null;
    if (!hasStairApproaches(layout, spawnTile, goalTile, goalTiles)) return null;
    if (upTile !== null && !hasStairApproaches(layout, goalTile, upTile, [upTile])) return null;
    const homeRoomId = !girls && number === 5 ? layout.roomsByTile[spawnTile] : null;
    const transferTile = girls ? choose(bedrooms, random).tile : null;
    const patrolLinks = corridorLinks(routes, upTile === null ? [goalTile] : [goalTile, upTile], width);
    if (!hasConnectedPatrol(patrolLinks)) return null;
    const lookouts = doorwayLookouts(rooms, patrolLinks);
    const difficulty = Math.max(0, 4 - number);
    const patrolSpeed = PATROL_SPEED + 0.1 * difficulty;
    const chaseSpeed = CHASE_SPEED + 0.15 * difficulty;
    const floor = {
      ...layout, area, number, spawnTile, transferTile, homeRoomId, goalTile, goalTiles, upTile,
      patrolLinks, lookouts, random, guards: [], patrolSpeed, chaseSpeed,
      pickups: placeRoomItems(layout, homeRoomId, ITEM_IDS, randomSource(seed ^ 0xd174dc39)),
      crumbs: new Map(),
      empUntil: 0,
    };
    if (!girls && number >= 4) placePhone(floor, randomSource(seed ^ 0xab87db63));
    floor.cameras = placeCameras(floor, randomSource(seed ^ 0x62a3fb71));
    if (floor.cameras.length !== CAMERA_COUNTS[number] + (girls ? 4 : 0)) return null;

    const distance = walkableTiles(tiles, spawnTile, -1, width).distance;
    const transferDistance = girls ? walkableTiles(tiles, transferTile, -1, width).distance : null;
    const exit = tileCenter(goalTile, width);
    let candidates = [...patrolLinks.keys()].filter(tile => {
      const point = tileCenter(tile, width);
      return distance[tile] >= MIN_GUARD_DISTANCE && (!transferDistance || transferDistance[tile] >= 9) &&
        Math.hypot(point.x - exit.x, point.y - exit.y) >= 4;
    });
    const guardCount = GUARD_COUNTS[number] + (girls ? 3 : 0);
    if (candidates.length < guardCount) return null;
    for (let index = 0; index < guardCount; index += 1) {
      const separation = tile => {
        const point = tileCenter(tile, width);
        return Math.min(...floor.guards.map(guard => Math.hypot(guard.x - point.x, guard.y - point.y)));
      };
      const spaced = candidates.filter(tile => separation(tile) >= GUARD_SPAWN_SPACING);
      const tile = spaced.length ? choose(spaced, random) :
        candidates.reduce((farthest, tile) => separation(tile) > separation(farthest) ? tile : farthest);
      candidates = candidates.filter(candidate => candidate !== tile);
      const guard = {
        ...tileCenter(tile, width),
        angle: 0,
        targetAngle: 0,
        mode: 'patrol',
        patrolTile: tile,
        previousPatrolTile: -1,
        lookTime: 0,
        lookCooldown: 1 + 2 * random(),
        path: [],
        pathIndex: 0,
        pathTarget: -1,
        lastSeen: null,
        unseenTime: 0,
        noticeTime: 0,
        stunnedUntil: 0,
      };
      choosePatrolPath(floor, guard);
      const next = guard.path[guard.pathIndex];
      guard.angle = guard.targetAngle = Math.atan2(next.y - guard.y, next.x - guard.x);
      floor.guards.push(guard);
    }
    stealth.initializeDoors(floor);
    return floor;
  }

  function createFloor(number, seed, kind, area = 'boys') {
    const random = randomSource(seed);
    const profile = kind ?? choose(LAYOUTS, random);
    const depth = 5 - number;
    const dense = area === 'girls';
    for (let attempt = 0; attempt < FLOOR_GENERATION_ATTEMPTS; attempt += 1) {
      const layout = createLayout(random, profile, depth, dense);
      const floor = populateFloor(layout, number, seed, random, area);
      if (floor) return floor;
    }

    // A fixed layout and placement seed keeps an exceptional floor playable.
    const fallbackSeed = 0;
    const fallbackRandom = randomSource(fallbackSeed);
    const layout = createLayout(fallbackRandom, 'straight', depth, dense, true);
    const floor = populateFloor(layout, number, fallbackSeed, fallbackRandom, area);
    if (!floor) throw new Error('The fallback floor is invalid');
    return floor;
  }

  function placePhone(floor, random) {
    if (random() >= PHONE_SPAWN_CHANCE) return;
    const occupied = new Set(floor.pickups.map(item => floor.roomsByTile[tileAt(item.x, item.y, floor.width)]));
    const rooms = floor.rooms.filter(room => !room.lounge && room.id !== floor.homeRoomId);
    const empty = rooms.filter(room => !occupied.has(room.id));
    const room = choose(empty.length ? empty : rooms, random);
    if (!empty.length) floor.pickups = floor.pickups.filter(item => (
      floor.roomsByTile[tileAt(item.x, item.y, floor.width)] !== room.id
    ));
    floor.pickups.push({ id: 'phone', ...tileCenter(room.tile, floor.width) });
  }

  function openLanding(floor, stair) {
    const { width, routes: [main], guards } = floor;
    const landing = stairLanding(main, stair);
    const farther = 2 * landing - stair;
    // Prefer the center in front of the stairs, with room to arrive past waiting guards.
    const candidates = [landing, landing - width, landing + width, farther, farther - width, farther + width];
    return candidates.find(tile => {
      const { x, y } = tileCenter(tile, width);
      return guards.every(guard => Math.hypot(x - guard.x, y - guard.y) > PLAYER_RADIUS + GUARD_RADIUS);
    }) ?? landing;
  }

  function placeKey(floor, room, random) {
    const { tiles, width } = floor;
    const occupied = furnitureTiles(floor);
    for (const item of floor.pickups) occupied.add(tileAt(item.x, item.y, width));
    occupied.add(room.hidingTile);
    const candidates = roomItemTiles(floor, room, occupied);
    const entrances = room.entrance.inside.map((tile, index) => {
      const inside = tileCenter(tile, width);
      const hall = tileCenter(room.entrance.hall[index], width);
      return { ...inside, angle: Math.atan2(inside.y - hall.y, inside.x - hall.x) };
    });
    const visibleFromEntrance = halfAngle => {
      const sight = { range: PLAYER_LIGHT.range, halfAngle, blocked: isSolid };
      return candidates.filter(tile => {
        const point = tileCenter(tile, width);
        return entrances.some(entrance => seesTarget(tiles, entrance, point, sight, width));
      });
    };
    const ahead = visibleFromEntrance(PLAYER_LIGHT.halfAngle);
    const visible = ahead.length ? ahead : visibleFromEntrance(Math.PI / 2);
    floor.pickups.push({ id: 'key', ...tileCenter(choose(visible.length ? visible : candidates, random), width) });
  }

  function generateDorm(game) {
    const dormSeed = game.area === 'girls' ? 0x8db3d2d5 : 0x4d9e6289;
    const seed = game.seed ^ dormSeed;
    const rooms = [];
    for (let number = 1; number <= 5; number += 1) {
      const floor = createFloor(number, seed ^ Math.imul(number, 0x9e3779b1), undefined, game.area);
      game.floors.set(number, floor);
      rooms.push(...floor.rooms.map(room => ({ floor, room })));
    }

    const random = randomSource(seed ^ 0x6110f377);
    const selected = shuffle(rooms, random).slice(0, KEY_COUNT - game.keysCollected);
    for (const { floor, room } of selected) placeKey(floor, room, random);
  }

  function enterFloor(game, number, arrivingFromPassage = false) {
    const floor = game.floors.get(number);
    placeSecretDoor(game, floor);
    const { width, spawnTile, goalTile, upTile } = floor;
    let arrival = arrivingFromPassage ? floor.transferTile : spawnTile;
    let angle;
    if (game.floor && !arrivingFromPassage) {
      const stair = game.floor.number < number ? goalTile : upTile;
      arrival = openLanding(floor, stair);
      angle = stairLanding(floor.routes[0], stair) > stair ? 0 : Math.PI;
    } else {
      const { previous } = walkableTiles(floor.openTiles, goalTile, arrival, width);
      const from = tileCenter(arrival, width);
      const next = tileCenter(previous[arrival], width);
      angle = Math.atan2(next.y - from.y, next.x - from.x);
    }
    setFloor(game, floor, tileCenter(arrival, width), angle);
  }

  function setFloor(game, floor, position, angle) {
    Object.assign(game.player, position, { angle });
    game.floor = floor;
    game.crumbDistance = 0;
    game.dismissedPickup = null;
    game.shot = null;
    game.alertCamera = null;
    game.cameraAlertUntil = 0;
    game.lastNoise = null;
    game.sprintDistance = null;
    game.nextSprintSoundAt = 0;
    game.smartphone.sprintTime = 0;
  }

  function createGame(seed) {
    const game = {
      seed: seed >>> 0,
      itemRandom: randomSource(seed ^ 0xe43aef29),
      secretRandom: randomSource(seed ^ 0x763d16a7),
      floors: new Map(),
      area: 'boys',
      secrets: new Map(),
      phoneCall: null,
      smartphone: {
        messages: [], sprintTime: 0, roommateMessaged: false,
        random: randomSource(seed ^ 0xa7084fee),
      },
      keypadOpen: false,
      study: null,
      phase: 'playing',
      everDetected: false,
      keysCollected: 0,
      time: 0,
      events: [],
      dev: { immune: false, fullLight: false, unlimitedStamina: false, disableThreats: false, overlay: false },
      player: {
        x: 0, y: 0, angle: 0, stamina: MAX_STAMINA, restTime: 0,
        sprintLocked: false, exhausted: false, sprinting: false,
        recovering: false, staminaRestoredAt: null, speedBoosted: false,
        speedBoostUntil: 0, freeSprintUntil: 0,
      },
      inventory: { passive: null, active: null },
      itemEffects: new Map(),
      useHintUntil: 0,
      floor: null,
    };
    generateDorm(game);
    enterFloor(game, 5);
    return game;
  }

  function castRay(tiles, x, y, dx, dy, limit, blocked = isWall, width = WIDTH) {
    let tileX = Math.floor(x);
    let tileY = Math.floor(y);
    const stepX = Math.sign(dx);
    const stepY = Math.sign(dy);
    const deltaX = stepX === 0 ? Infinity : Math.abs(1 / dx);
    const deltaY = stepY === 0 ? Infinity : Math.abs(1 / dy);
    let crossX = stepX === 0 ? Infinity : (stepX > 0 ? tileX + 1 - x : x - tileX) * deltaX;
    let crossY = stepY === 0 ? Infinity : (stepY > 0 ? tileY + 1 - y : y - tileY) * deltaY;

    while (Math.min(crossX, crossY) <= limit) {
      const distance = Math.min(crossX, crossY);
      if (Math.abs(crossX - crossY) < EPSILON) {
        if (blocked(tiles, tileX + stepX, tileY, width) || blocked(tiles, tileX, tileY + stepY, width)) return distance;
        tileX += stepX;
        tileY += stepY;
        crossX += deltaX;
        crossY += deltaY;
      } else if (crossX < crossY) {
        tileX += stepX;
        crossX += deltaX;
      } else {
        tileY += stepY;
        crossY += deltaY;
      }
      if (blocked(tiles, tileX, tileY, width)) return distance;
    }
    return limit;
  }

  function effectActive(until, time) {
    return until > time + EPSILON;
  }

  function guardLight(guard, floor, time) {
    if (floor && effectActive(floor.empUntil, time)) return null;
    return isAlerted(guard) ? CHASE_LIGHT : PATROL_LIGHT;
  }

  function playerLight(game) {
    return game.inventory.passive?.id === 'nightVision' ? NIGHT_VISION_LIGHT : PLAYER_LIGHT;
  }

  function roomHallView(floor, player, light = PLAYER_LIGHT) {
    const { width, tiles, roomsByTile, doors } = floor;
    const door = doors?.[roomsByTile[tileAt(player.x, player.y, width)]];
    if (!door) return null;
    const hall = tileCenter(door.hall[0], width);
    const threshold = tileCenter(door.tiles[0], width);
    const dx = hall.x - threshold.x;
    const dy = hall.y - threshold.y;
    const reach = Math.hypot(door.x - player.x, door.y - player.y) + 0.8;
    const sight = { ...light, range: Math.max(light.range, reach) };
    const faces = [door, ...door.tiles.map(tile => tileCenter(tile, width))];
    const lit = faces.some(({ x, y }) =>
      seesTarget(tiles, player, { x: x - 0.51 * dx, y: y - 0.51 * dy }, sight, width));
    if (!lit) return null;
    return { x: door.x + 0.51 * dx, y: door.y + 0.51 * dy, angle: Math.atan2(dy, dx), reach };
  }

  function maxStamina(game) {
    return MAX_STAMINA + (game.inventory.passive?.id === 'sneakers' ? SNEAKER_STAMINA : 0);
  }

  function seesTarget(tiles, actor, target, light, width = WIDTH) {
    const x = target.x - actor.x;
    const y = target.y - actor.y;
    const distance = Math.hypot(x, y);
    if (distance > light.range) return false;
    if (distance < EPSILON) return true;
    const dx = x / distance;
    const dy = y / distance;
    const facing = dx * Math.cos(actor.angle) + dy * Math.sin(actor.angle);
    return facing >= Math.cos(light.halfAngle) - EPSILON &&
      castRay(tiles, actor.x, actor.y, dx, dy, distance, light.blocked, width) >= distance - EPSILON;
  }

  function cameraSeesPlayer(floor, camera, player, time) {
    const x = player.x - camera.x;
    const y = player.y - camera.y;
    const reach = CAMERA_SCAN.range + PLAYER_RADIUS;
    if (x * x + y * y > reach * reach) return false;

    const heading = cameraAngle(camera, time);
    const difference = Math.atan2(y, x) - heading;
    const relative = Math.atan2(Math.sin(difference), Math.cos(difference));
    const angle = heading + Math.max(-CAMERA_SCAN.halfAngle, Math.min(CAMERA_SCAN.halfAngle, relative));
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const distance = Math.max(0, Math.min(CAMERA_SCAN.range, x * dx + y * dy));
    if ((x - dx * distance) ** 2 + (y - dy * distance) ** 2 > PLAYER_RADIUS ** 2 + EPSILON) return false;
    return castRay(floor.tiles, camera.x, camera.y, dx, dy, distance, isSolid, floor.width) >= distance - EPSILON;
  }

  function cameraGuard(game) {
    const { floor, player, time } = game;
    const camera = floor.cameras.find(camera => cameraSeesPlayer(floor, camera, player, time));
    if (!camera) return null;
    let nearest = null;
    let bestDistance = Infinity;
    for (const guard of floor.guards) {
      if (effectActive(guard.stunnedUntil, time)) continue;
      const distance = Math.hypot(guard.x - player.x, guard.y - player.y);
      if (distance >= bestDistance) continue;
      bestDistance = distance;
      nearest = guard;
    }
    if (nearest) {
      game.alertCamera = camera;
      game.cameraAlertUntil = time + 1.1;
    }
    return nearest;
  }

  function canStand({tiles, width, kind}, x, y, radius) {
    for (let row = Math.floor(y - radius); row <= Math.floor(y + radius); row += 1) {
      for (let column = Math.floor(x - radius); column <= Math.floor(x + radius); column += 1) {
        if (!(kind === 'study' ? isStudyDesk(column, row) : isSolid(tiles, column, row, width))) continue;
        const dx = x - Math.max(column, Math.min(column + 1, x));
        const dy = y - Math.max(row, Math.min(row + 1, y));
        if (dx * dx + dy * dy < radius * radius) return false;
      }
    }
    return true;
  }

  function itemInReach({ floor, player }, item) {
    return seesTarget(floor.tiles, player, item, ITEM_REACH, floor.width);
  }

  function nearbyItem(game) {
    const { floor, player } = game;
    let nearest = null;
    let bestDistance = Infinity;
    for (const item of floor.pickups) {
      const distance = Math.hypot(item.x - player.x, item.y - player.y);
      if (distance >= bestDistance || !itemInReach(game, item)) continue;
      bestDistance = distance;
      nearest = item;
    }
    return nearest;
  }

  function pickupItem(game, item) {
    const { player, floor, inventory } = game;
    const { id, x, y } = item;
    const index = floor.pickups.indexOf(item);
    if (id === 'key') {
      game.keysCollected += 1;
      floor.pickups.splice(index, 1);
      return;
    }
    const { type } = items[id];
    const before = maxStamina(game);
    const previous = inventory[type];
    inventory[type] = { id, floorNumber: floor.number, pickedUpAt: game.time };
    if (id === 'phone') inventory[type].foundFloor = item.foundFloor ?? floor.number;
    player.stamina *= maxStamina(game) / before;
    if (previous) {
      floor.pickups[index] = { id: previous.id, x, y };
      if (previous.id === 'phone') floor.pickups[index].foundFloor = previous.foundFloor;
    } else floor.pickups.splice(index, 1);
    if (type === 'passive') game.crumbDistance = 0;
    else game.useHintUntil = 0;
    game.dismissedPickup = item;
  }

  function hasItemRoute(game) {
    const { passive } = game.inventory;
    return game.area !== 'passage' && passive?.id === 'aiGlasses' && passive.floorNumber === game.floor.number;
  }

  function heldItem(game) {
    const { passive } = game.inventory;
    return passive?.id === 'aiGlasses' && !hasItemRoute(game) ? null : passive;
  }

  function itemRoute(game) {
    if (!hasItemRoute(game)) return [];
    const { floor, player } = game;
    const start = tileAt(player.x, player.y, floor.width);
    const base = floor.openTiles ?? floor.tiles;
    const tiles = floor.upTile === null ? base : base.slice();
    if (floor.upTile !== null) tiles[floor.upTile] = WALL;
    const { distance, previous } = walkableTiles(tiles, start, -1, floor.width);
    let nearest = -1;
    for (const tile of floor.goalTiles) {
      if (distance[tile] >= 0 && (nearest === -1 || distance[tile] < distance[nearest])) nearest = tile;
    }
    const path = [];
    for (let tile = nearest; tile !== -1; tile = previous[tile]) path.push(tileCenter(tile, floor.width));
    return path.reverse();
  }

  function leaveCrumbs(game, startX, startY, distance) {
    const { floor, player } = game;
    for (let travel = CRUMB_SPACING - game.crumbDistance; travel <= distance; travel += CRUMB_SPACING) {
      const x = startX + (player.x - startX) * travel / distance;
      const y = startY + (player.y - startY) * travel / distance;
      floor.crumbs.set(tileAt(x * 2, y * 2, floor.width * 2), { x, y });
    }
    game.crumbDistance = (game.crumbDistance + distance) % CRUMB_SPACING;
  }

  function exhaust(player) {
    player.stamina = 0;
    player.restTime = 0;
    player.sprintLocked = true;
    player.exhausted = true;
  }

  function updateSprintMessage({ smartphone, area }, sprintTime) {
    const previous = smartphone.sprintTime;
    smartphone.sprintTime = sprintTime > 0 && (area === 'boys' || area === 'girls')
      ? previous + sprintTime : 0;
    if (previous < SPRINT_MESSAGE_TIME - EPSILON && smartphone.sprintTime >= SPRINT_MESSAGE_TIME - EPSILON) {
      smartphone.messages.push({ room: DORM_CHAT, sender: '학생', text: choose(SPRINT_MESSAGES, smartphone.random) });
    }
  }

  function updatePlayer(game, input, dt) {
    const { player, floor } = game;
    if (game.dev.unlimitedStamina) {
      player.stamina = maxStamina(game);
      player.exhausted = false;
      player.sprintLocked = false;
    }
    if (!input.sprint || input.sprintReleased) player.sprintLocked = false;

    const magnitude = Math.hypot(input.x, input.y);
    const freeSprint = game.dev.unlimitedStamina || effectActive(player.freeSprintUntil, game.time);
    const canSprint = magnitude > 0 && input.sprint && !player.sprintLocked && !player.exhausted && player.stamina > EPSILON;
    const sprintTime = canSprint ? (freeSprint ? dt : Math.min(dt, player.stamina)) : 0;
    const speed = player.exhausted ? EXHAUSTED_SPEED : WALK_SPEED;
    const sneakers = game.inventory.passive?.id === 'sneakers';
    const runningSpeed = sneakers ? RUN_SPEED * 1.1 : RUN_SPEED;
    const boost = effectActive(player.speedBoostUntil, game.time) ? 1.5 : 1;
    const travel = (speed * dt + (runningSpeed - speed) * sprintTime) * boost;
    const startX = player.x;
    const startY = player.y;

    if (magnitude > 0) {
      const x = startX + travel * input.x / magnitude;
      const y = startY + travel * input.y / magnitude;
      if (canStand(floor, x, startY, PLAYER_RADIUS)) player.x = x;
      if (canStand(floor, player.x, y, PLAYER_RADIUS)) player.y = y;
    }

    const distance = Math.hypot(player.x - startX, player.y - startY);
    if (distance > EPSILON) {
      player.angle = Math.atan2(player.y - startY, player.x - startX);
      if (game.inventory.passive?.id === 'bread' && floor.rooms.length) leaveCrumbs(game, startX, startY, distance);
    }

    player.sprinting = distance > EPSILON && sprintTime > 0;
    updateSprintMessage(game, player.sprinting ? sprintTime : 0);
    player.speedBoosted = boost > 1 || (player.sprinting && sneakers);
    player.recovering = false;
    if (player.sprinting) {
      player.restTime = 0;
      if (!freeSprint) {
        player.stamina -= sprintTime;
        if (player.stamina <= EPSILON) exhaust(player);
      }
    } else {
      player.restTime += dt;
      const recoveryTime = Math.max(0, Math.min(dt, player.restTime - RECOVERY_DELAY));
      const maximum = maxStamina(game);
      const rate = maximum / (player.exhausted ? 7 : 4);
      const previous = player.stamina;
      player.stamina += recoveryTime * rate;
      if (player.stamina >= maximum - EPSILON) {
        player.stamina = maximum;
        player.exhausted = false;
      }
      player.recovering = player.stamina > previous + EPSILON;
      if (player.recovering && player.stamina === maximum) player.staminaRestoredAt = game.time;
    }
    return distance;
  }

  function canApproach(floor, guard, x, y) {
    const regularPatrol = guard.mode === 'patrol' && guard.pathTarget === -1;
    const spacing = regularPatrol ? PATROL_SPACING : PURSUIT_SPACING;
    for (const other of floor.guards) {
      if (other === guard) continue;
      const after = (other.x - x) ** 2 + (other.y - y) ** 2;
      if (after >= spacing * spacing) continue;
      const before = (other.x - guard.x) ** 2 + (other.y - guard.y) ** 2;
      if (after < before - EPSILON) return false;
    }
    return true;
  }

  function moveToward(floor, guard, target, travel) {
    const dx = target.x - guard.x;
    const dy = target.y - guard.y;
    const distance = Math.hypot(dx, dy);
    if (distance < EPSILON) return travel;

    guard.targetAngle = Math.atan2(dy, dx);
    const fraction = Math.min(1, travel / distance);
    const x = distance <= travel ? target.x : guard.x + dx * fraction;
    const y = distance <= travel ? target.y : guard.y + dy * fraction;
    if (!canStand(floor, x, y, GUARD_RADIUS) || !canApproach(floor, guard, x, y)) return -1;
    guard.x = x;
    guard.y = y;
    return Math.max(0, travel - distance);
  }

  function setPath(guard, { tiles, width, doorRevision }, target) {
    const start = tileAt(guard.x, guard.y, width);
    const { distance, previous } = walkableTiles(tiles, start, target, width);
    guard.pathRevision = doorRevision;
    if (distance[target] >= 0) setPathFromSearch(guard, target, previous, width);
    else {
      guard.path = [];
      guard.pathIndex = 0;
      guard.pathTarget = target;
    }
  }

  function setPathFromSearch(guard, target, previous, width) {
    const path = [];
    for (let tile = target; tile !== -1; tile = previous[tile]) path.push(tileCenter(tile, width));
    guard.path = path.reverse();
    guard.pathIndex = 0;
    guard.pathTarget = target;
  }

  function followPath(floor, guard, travel) {
    while (travel > EPSILON && guard.pathIndex < guard.path.length) {
      travel = moveToward(floor, guard, guard.path[guard.pathIndex], travel);
      if (travel > EPSILON) guard.pathIndex += 1;
    }
    return travel;
  }

  function returnToPatrol(floor, guard) {
    guard.mode = 'patrol';
    guard.unseenTime = 0;
    guard.lastSeen = null;
    guard.lastSeenDirectTile = null;
    guard.witnessedDoor = null;
    guard.investigation = null;
    guard.lookTime = 0;
    guard.lookCooldown = 1;
    if (rejoinPatrol(floor, guard)) guard.exitDoor = null;
    else guard.exitDoor = floor.doors?.[floor.roomsByTile[tileAt(guard.x, guard.y, floor.width)]] ?? null;
  }

  function isAlerted(guard) {
    return guard.mode === 'chase' || guard.mode === 'search';
  }

  function clearAlert(floor, preserveInvestigation = false) {
    for (const guard of floor.guards) {
      guard.noticeTime = 0;
      if (guard.mode !== 'patrol' && !(preserveInvestigation && guard.mode === 'investigate')) returnToPatrol(floor, guard);
    }
  }

  function jumpToFloor(game, number) {
    if (game.phase !== 'playing' || (game.area !== 'boys' && game.area !== 'girls') ||
      !Number.isInteger(number) || number < 1 || number > 5 || number === game.floor.number) return false;
    clearAlert(game.floor);
    if (number < game.floor.number && game.inventory.passive?.id === 'aiGlasses') game.inventory.passive = null;
    enterFloor(game, number);
    return true;
  }

  function showItemEffect(game, id, { key = 'used', until, floorNumber = null } = {}) {
    game.itemEffects.set(`${id}:${key}`, {
      id, key, startedAt: game.time, until: until ?? game.time + 1.5,
      timed: until !== undefined, floorNumber,
    });
  }

  function beginPhoneCall(game) {
    const { floor, inventory } = game;
    const foundHere = game.area === 'boys' && floor.number >= 4 &&
      (inventory.active.foundFloor ?? inventory.active.floorNumber) === floor.number;
    const code = foundHere ? Array.from({length: 4}, () => Math.floor(game.secretRandom() * 10)).join('') : null;
    game.phoneCall = {
      code, targetFloor: floor.number - 1, spent: false,
      lines: code === null ? [PHONE_BATTERY_LINE] : [[...code].join('... '), PHONE_BATTERY_LINE],
    };
  }

  function placeSecretDoor(game, floor) {
    const secret = game.secrets.get(floor.number);
    if (!secret || floor.secret || floor.area !== 'boys') return;
    const occupied = new Set(floor.pickups.map(item => tileAt(item.x, item.y, floor.width)));
    const rooms = floor.rooms.filter(room => !occupied.has(room.tile));
    const room = choose(rooms.length ? rooms : floor.rooms, randomSource(secret.seed));
    floor.secret = { ...tileCenter(room.tile, floor.width), code: secret.code };
  }

  function revealPhoneLine(game, index) {
    const call = game.phoneCall;
    if (!call || call.spent || index !== call.lines.length - 1) return;
    call.spent = true;
    game.inventory.active = null;
    showItemEffect(game, 'phone', { key: 'spent' });
    if (call.code !== null && !game.secrets.has(call.targetFloor)) {
      game.secrets.set(call.targetFloor, { code: call.code, seed: Math.floor(game.secretRandom() * 4294967296) });
      const visited = game.floors.get(call.targetFloor);
      if (visited) placeSecretDoor(game, visited);
    }
  }

  function nearbySecret(game) {
    return game.area === 'boys' && game.floor.secret && itemInReach(game, game.floor.secret);
  }

  function openSecretPassage(game, code) {
    if (!game.keypadOpen || !nearbySecret(game) || game.floor.secret.code !== code) return false;
    game.keypadOpen = false;
    clearAlert(game.floor);
    game.area = 'passage';
    const passage = createPassage(game.floor.number);
    setFloor(game, passage, tileCenter(passage.spawnTile, passage.width), 0);
    return true;
  }

  function leavePassage(game) {
    const { player } = game;
    const number = game.floor.number;
    player.stamina *= MAX_STAMINA / maxStamina(game);
    game.inventory.passive = game.inventory.active = null;
    game.itemEffects.clear();
    game.useHintUntil = 0;
    player.speedBoostUntil = player.freeSprintUntil = 0;
    player.speedBoosted = false;
    game.floors.clear();
    game.secrets.clear();

    if (game.secretRandom() < 0.8) {
      game.area = 'girls';
      generateDorm(game);
      enterFloor(game, number, true);
    } else {
      game.area = 'study';
      game.study = {
        distance: 0, flickerDistance: 10 + game.secretRandom() * 4,
        scareAt: null, changeAt: null, dimmed: false,
      };
      const study = { kind: 'study', number, guards: [], cameras: [], rooms: [], pickups: [] };
      setFloor(game, study, { x: 0.5, y: 0.5 }, 0);
    }
  }

  function updateStudy(game, distance) {
    const { study, time, secretRandom } = game;
    study.distance += distance;
    if (study.scareAt === null && study.distance >= study.flickerDistance) {
      study.scareAt = time + 3 + secretRandom() * 2;
      study.changeAt = time;
    }
    if (study.scareAt === null) return;
    if (time >= study.scareAt) {
      game.phase = 'scared';
      return;
    }
    if (time >= study.changeAt) {
      study.dimmed = !study.dimmed;
      study.changeAt = time + (study.dimmed ? 0.15 + secretRandom() * 0.16 : 0.32 + secretRandom() * 0.55);
    }
  }

  function useItem(game) {
    const { inventory, floor, player, time } = game;
    if (!inventory.active) return;
    const { id } = inventory.active;
    let feedback;
    switch (id) {
      case 'phone':
        beginPhoneCall(game);
        return;
      case 'monster':
        if (player.stamina < maxStamina(game)) player.staminaRestoredAt = time;
        player.stamina = maxStamina(game);
        player.exhausted = false;
        player.sprintLocked = false;
        player.speedBoostUntil = time + 7;
        feedback = { key: 'speed', until: player.speedBoostUntil };
        break;
      case 'bbGun': {
        let target = null;
        let nearest = Infinity;
        for (const guard of floor.guards) {
          if (!isAlerted(guard)) continue;
          const distance = Math.hypot(guard.x - player.x, guard.y - player.y);
          if (distance >= nearest) continue;
          target = guard;
          nearest = distance;
        }
        if (!target) {
          game.useHintUntil = time + 2;
          return;
        }
        game.shot = { from: { x: player.x, y: player.y }, to: { x: target.x, y: target.y }, startedAt: time };
        clearAlert(floor);
        target.stunnedUntil = time + 3;
        feedback = { key: 'stun', until: target.stunnedUntil, floorNumber: floor.number };
        break;
      }
      case 'reagent':
        if (game.itemRandom() < 0.5) {
          exhaust(player);
          feedback = { key: 'exhausted' };
        } else {
          player.freeSprintUntil = time + 5;
          feedback = { key: 'freeSprint', until: player.freeSprintUntil };
        }
        break;
      case 'emp':
        floor.empUntil = time + 4;
        clearAlert(floor);
        game.cameraAlertUntil = 0;
        feedback = { key: 'blackout', until: floor.empUntil, floorNumber: floor.number };
        break;
      default:
        return;
    }
    showItemEffect(game, id, feedback);
    game.useHintUntil = 0;
    if (items[id].consumable) inventory.active = null;
  }

  function rejoinPatrol({tiles, width, guards, patrolLinks}, guard, avoidGuards = false) {
    const start = tileAt(guard.x, guard.y, width);
    const open = avoidGuards ? tiles.slice() : tiles;
    let stepsByDirection;
    if (avoidGuards) {
      for (const other of guards) {
        if (other === guard) continue;
        const occupied = tileAt(other.x, other.y, width);
        if (occupied !== start) open[occupied] = WALL;
      }
      // Prefer a right-hand detour so guards approaching head-on take different sides.
      const target = tileCenter(guard.pathTarget, width);
      const dx = target.x - guard.x;
      const dy = target.y - guard.y;
      const horizontal = Math.abs(dx) >= Math.abs(dy);
      const forward = horizontal ? Math.sign(dx) || 1 : Math.sign(dy) * width;
      const right = horizontal ? forward * width : -Math.sign(dy);
      stepsByDirection = [right, forward, -right, -forward];
    }

    const { distance, previous } = walkableTiles(open, start, -1, width, stepsByDirection);
    let closest = Infinity;
    for (const tile of patrolLinks.keys()) {
      const steps = distance[tile];
      if (steps < 0 || steps >= closest) continue;
      closest = steps;
      guard.patrolTile = tile;
    }
    if (closest < Infinity) {
      guard.previousPatrolTile = -1;
      setPathFromSearch(guard, guard.patrolTile, previous, width);
    }
    return closest < Infinity;
  }

  function setPatrolStep(guard, tile, width) {
    guard.previousPatrolTile = guard.patrolTile;
    guard.patrolTile = tile;
    guard.path = [tileCenter(tile, width)];
    guard.pathIndex = 0;
    guard.pathTarget = -1;
  }

  function choosePatrolPath(floor, guard) {
    const next = [...floor.patrolLinks.get(guard.patrolTile)].filter(tile => tile !== guard.previousPatrolTile);
    const tile = next.length > 1 ? choose(next, floor.random) : next[0] ?? guard.previousPatrolTile;
    setPatrolStep(guard, tile, floor.width);
  }

  function patrol(floor, guard, dt) {
    guard.lookCooldown = Math.max(0, guard.lookCooldown - dt);
    if (guard.lookTime > 0) {
      guard.lookTime -= dt;
      return;
    }

    let travel = followPath(floor, guard, floor.patrolSpeed * dt);
    while (travel > EPSILON) {
      const places = floor.lookouts.get(guard.patrolTile);
      if (places && guard.lookCooldown === 0 && floor.random() < 0.58) {
        const point = tileCenter(choose(places, floor.random), floor.width);
        guard.targetAngle = Math.atan2(point.y - guard.y, point.x - guard.x);
        guard.lookTime = 0.65;
        guard.lookCooldown = 3 + floor.random() * 2;
        return;
      }
      choosePatrolPath(floor, guard);
      travel = followPath(floor, guard, travel);
    }
    if (travel < 0) {
      if (guard.pathTarget === -1) {
        setPatrolStep(guard, guard.previousPatrolTile, floor.width);
      } else {
        rejoinPatrol(floor, guard, true);
        guard.lookTime = 0.2;
      }
    }
  }

  function clearPath({tiles, width}, guard, target, distance) {
    const dx = (target.x - guard.x) / distance;
    const dy = (target.y - guard.y) / distance;
    const limit = distance - EPSILON;
    return [0, -GUARD_RADIUS, GUARD_RADIUS].every(offset => (
      castRay(tiles, guard.x - dy * offset, guard.y + dx * offset, dx, dy, limit, isSolid, width) >= limit
    ));
  }

  function pursuePoint(floor, guard, target, travel) {
    const distance = Math.hypot(target.x - guard.x, target.y - guard.y);
    if (distance < EPSILON) return;

    if (clearPath(floor, guard, target, distance)) {
      guard.pathTarget = -1;
      moveToward(floor, guard, target, travel);
      return;
    }

    const targetTile = tileAt(target.x, target.y, floor.width);
    if (targetTile !== guard.pathTarget || guard.pathRevision !== floor.doorRevision) setPath(guard, floor, targetTile);
    followPath(floor, guard, travel);
  }

  function approachDoor(game, guard, door, side, travel) {
    const { floor } = game;
    if (stealth.doorDistance(floor, guard, door, castRay) < Infinity) {
      stealth.setDoor(game, door, true, 'guard');
      guard.pathTarget = -1;
      return true;
    }
    const [first, last] = door[side].map(tile => tileCenter(tile, floor.width));
    const closer = Math.hypot(first.x - guard.x, first.y - guard.y) <= Math.hypot(last.x - guard.x, last.y - guard.y);
    pursuePoint(floor, guard, closer ? first : last, travel);
    return false;
  }

  function routeInvestigation(floor, guard, noise) {
    const { target, previous, distance } = stealth.investigationPath(floor, guard, noise);
    guard.pathRevision = floor.doorRevision;
    setPathFromSearch(guard, target, previous, floor.width);
    return distance;
  }

  function startInvestigation(floor, guard, noise, time) {
    const previous = guard.investigation;
    const door = stealth.investigationDoor(floor, noise);
    const continuing = door !== null && previous?.door === door;
    const speed = floor.patrolSpeed * (noise.type === 'sprint' ? SPRINT_INVESTIGATION_BOOST : 1);
    const distance = routeInvestigation(floor, guard, noise);
    guard.mode = 'investigate';
    guard.investigation = {
      noise, door, speed, heardAt: time, until: time + 2 + distance / speed,
      checkedDoor: continuing && previous.checkedDoor,
      peekUntil: continuing ? previous.peekUntil : 0,
    };
  }

  function investigate(game, guard, dt) {
    const { floor, time } = game;
    const inspection = guard.investigation;
    const { noise, door, speed, until, peekUntil } = inspection;
    if (time >= until) {
      returnToPatrol(floor, guard);
      return;
    }
    if (time < peekUntil) {
      guard.targetAngle = Math.atan2(door.y - guard.y, door.x - guard.x);
      return;
    }
    if (guard.pathRevision !== floor.doorRevision) routeInvestigation(floor, guard, noise);
    if (followPath(floor, guard, speed * dt) <= EPSILON) return;

    guard.targetAngle = Math.atan2(noise.y - guard.y, noise.x - guard.x);
    if (!door || door.open || inspection.checkedDoor) return;
    const guardRoom = floor.roomsByTile[tileAt(guard.x, guard.y, floor.width)];
    if (guardRoom === door.roomId || stealth.doorDistance(floor, guard, door, castRay) === Infinity) return;
    inspection.checkedDoor = true;
    if (floor.random() < INVESTIGATION_DOOR_CHANCE) {
      stealth.setDoor(game, door, true, 'guard');
      inspection.peekUntil = time + INVESTIGATION_PEEK_TIME;
      guard.targetAngle = Math.atan2(door.y - guard.y, door.x - guard.x);
    }
  }

  function updateWitnessedDoor(floor, guard, player, directSight) {
    const current = tileAt(player.x, player.y, floor.width);
    const roomId = floor.roomsByTile[current];
    const door = floor.doorByTile?.get(guard.lastSeenDirectTile);
    // Seeing the threshold is enough to follow an entry that ends just out of sight.
    if (isAlerted(guard) && door?.roomId === roomId) guard.witnessedDoor = door;
    else if (directSight && guard.witnessedDoor?.roomId !== roomId) guard.witnessedDoor = null;
    guard.lastSeenDirectTile = directSight ? current : null;
  }

  function pursuePlayer(game, guard, dt) {
    const { floor } = game;
    const travel = floor.chaseSpeed * dt;
    const door = guard.witnessedDoor;
    const guardRoom = floor.roomsByTile[tileAt(guard.x, guard.y, floor.width)];
    if (door && !door.open && guardRoom !== door.roomId && !approachDoor(game, guard, door, 'hall', travel)) return;
    if (guard.mode === 'chase' || !door) {
      pursuePoint(floor, guard, guard.lastSeen, travel);
      return;
    }

    const center = tileCenter(floor.rooms[door.roomId].tile, floor.width);
    if (Math.hypot(center.x - guard.x, center.y - guard.y) > 0.1) pursuePoint(floor, guard, center, travel);
    else {
      const heading = Math.atan2(center.y - door.y, center.x - door.x);
      guard.targetAngle = heading + Math.sin(guard.unseenTime * 4) * Math.PI / 2;
    }
  }

  function turnGuard(guard, dt) {
    const speed = guard.mode === 'patrol' ? PATROL_TURN_SPEED : CHASE_TURN_SPEED;
    const difference = guard.targetAngle - guard.angle;
    const shortest = Math.atan2(Math.sin(difference), Math.cos(difference));
    guard.angle += Math.sign(shortest) * Math.min(Math.abs(shortest), speed * dt);
  }

  function updateGuard(game, guard, light, dt, tracked) {
    const { floor, player, time } = game;
    const directSight = light && seesTarget(floor.tiles, guard, player, light, floor.width);
    const visible = tracked || directSight;
    if (!isAlerted(guard)) {
      guard.noticeTime = visible ? guard.noticeTime + dt : 0;
      if (visible && !tracked && guard.noticeTime < NOTICE_TIME - EPSILON) {
        guard.lastSeenDirectTile = directSight ? tileAt(player.x, player.y, floor.width) : null;
        guard.targetAngle = Math.atan2(player.y - guard.y, player.x - guard.x);
        turnGuard(guard, dt);
        return;
      }
    }

    updateWitnessedDoor(floor, guard, player, directSight);
    if (visible) {
      if (!isAlerted(guard)) guard.pathTarget = -1;
      if (!game.everDetected) {
        game.smartphone.messages.push({
          room: DORM_CHAT,
          sender: '사감팀장',
          text: '현재 무단이탈을 한 학생이 확인된 관계로 1층 출입문을 잠그도록 하겠습니다.',
        });
      }
      game.everDetected = true;
      guard.mode = 'chase';
      guard.investigation = null;
      guard.exitDoor = null;
      guard.noticeTime = 0;
      guard.lastSeen = { x: player.x, y: player.y };
      guard.unseenTime = 0;
    } else if (isAlerted(guard)) {
      guard.mode = 'search';
      guard.unseenTime += dt;
      const searchTime = guard.witnessedDoor ? ROOM_SEARCH_TIME : SEARCH_TIME;
      if (guard.unseenTime >= searchTime - EPSILON) returnToPatrol(floor, guard);
    }

    if (guard.mode === 'investigate') investigate(game, guard, dt);
    else if (isAlerted(guard)) pursuePlayer(game, guard, dt);
    else {
      const roomDoor = floor.doors?.[floor.roomsByTile[tileAt(guard.x, guard.y, floor.width)]];
      if (roomDoor && !roomDoor.open) guard.exitDoor = roomDoor;
      if (!guard.exitDoor) patrol(floor, guard, dt);
      else if (guard.exitDoor.open || approachDoor(game, guard, guard.exitDoor, 'inside', floor.patrolSpeed * dt)) {
        guard.exitDoor = null;
        rejoinPatrol(floor, guard);
      }
    }
    turnGuard(guard, dt);
  }

  function exitNeedsKey(game) {
    return game.floor.number === 1 && (game.area === 'boys' || game.area === 'girls') &&
      game.everDetected && game.keysCollected === 0;
  }

  function step(game, input, dt) {
    game.events.length = 0;
    if (game.phase !== 'playing' || game.phoneCall || game.keypadOpen) return;
    game.time += dt;
    for (const [key, effect] of game.itemEffects) {
      if (!effectActive(effect.until, game.time)) game.itemEffects.delete(key);
    }
    if (game.dismissedPickup && !itemInReach(game, game.dismissedPickup)) game.dismissedPickup = null;
    let door = input.door ? nearbyDoor(game) : null;
    if (input.interact && (game.area === 'boys' || game.area === 'girls')) {
      const item = nearbyItem(game);
      if (item) pickupItem(game, item);
      else if (nearbySecret(game)) game.keypadOpen = true;
      else {
        door ??= nearbyDoor(game);
        if (!door) useItem(game);
      }
      if (game.phoneCall || game.keypadOpen) return;
    }
    if (door) stealth.toggleDoor(game, door, PLAYER_RADIUS, GUARD_RADIUS);
    const distance = updatePlayer(game, input, dt);
    stealth.updateSprintSound(game, distance);
    stealth.closeOverdueDoors(game, PLAYER_RADIUS, GUARD_RADIUS);
    if (game.area === 'study') {
      updateStudy(game, distance);
      return;
    }
    const { player, floor, time } = game;

    const tile = tileAt(player.x, player.y, floor.width);
    if (game.area === 'passage') {
      if (tile === floor.goalTile) leavePassage(game);
      return;
    }
    const goingUp = tile === floor.upTile;
    if (goingUp || (floor.goalTiles.includes(tile) && !exitNeedsKey(game))) {
      if (!goingUp && game.inventory.passive?.id === 'aiGlasses') {
        game.inventory.passive = null;
        showItemEffect(game, 'aiGlasses', { key: 'spent' });
      }
      if (floor.number === 1 && !goingUp) game.phase = 'escaped';
      else {
        if (!goingUp && floor.number === 5 && !game.smartphone.roommateMessaged) {
          game.smartphone.roommateMessaged = true;
          game.smartphone.messages.push({ room: '룸메', sender: '룸메', text: '? 어디감' });
        }
        clearAlert(floor);
        enterFloor(game, floor.number + (goingUp ? 1 : -1));
      }
      return;
    }

    const inHome = floor.homeRoomId !== null && floor.roomsByTile[tile] === floor.homeRoomId;
    if (inHome) clearAlert(floor, true);
    stealth.hearPlayer(game, startInvestigation);
    if (game.dev.disableThreats) {
      game.alertCamera = null;
      game.cameraAlertUntil = 0;
      return;
    }
    const tracked = !inHome && !effectActive(floor.empUntil, time) ? cameraGuard(game) : null;
    for (const guard of floor.guards) {
      if (effectActive(guard.stunnedUntil, time)) continue;
      const light = inHome ? null : guardLight(guard, floor, time);
      updateGuard(game, guard, light, dt, tracked === guard);
      if (!game.dev.immune && light && Math.hypot(player.x - guard.x, player.y - guard.y) <= PLAYER_RADIUS + GUARD_RADIUS) {
        game.phase = 'caught';
        return;
      }
    }
  }

  function nearbyDoor(game) {
    return stealth.nearbyDoor(game, castRay);
  }

  const core = {
    WIDTH, HEIGHT, PLAYER_RADIUS, GUARD_RADIUS, MAX_STAMINA, PLAYER_LIGHT, SHOT_DURATION, CAMERA_SCAN,
    createFloor, createGame, jumpToFloor, step, guardLight, playerLight, maxStamina, nearbyItem, hasItemRoute, itemRoute, heldItem,
    nearbyDoor, roomHallView, isAlerted, exitNeedsKey,
    nearbySecret, revealPhoneLine, openSecretPassage, isStudyDesk,
    cameraAngle, cameraSeesPlayer, cameraSweepTiles,
    isWall, isSolid, tileAt, tileCenter, walkableTiles, castRay, seesTarget,
  };

  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.DormEscape = core;
})(globalThis);
