-- name: Snake
-- about: Eat the apples, don't bite your tail! Steer with the arrows. Plays itself when nobody's playing.
-- params: {}
local C = 2                  -- cell size in pixels
local GW, GH = W // C, (H - 0) // C
local snake, dir, nextDir, apple, score, best, alive, idle, stepT, deadT

local function reset()
  snake = {{x = 8, y = 8}, {x = 7, y = 8}, {x = 6, y = 8}}
  dir, nextDir = {x = 1, y = 0}, {x = 1, y = 0}
  score, alive, stepT = 0, true, 0
end
local function occupied(x, y)
  for _, s in ipairs(snake) do if s.x == x and s.y == y then return true end end
  return false
end
local function placeApple()
  repeat apple = {x = math.random(0, GW - 1), y = math.random(0, GH - 1)} until not occupied(apple.x, apple.y)
end

function setup() best = 0; idle = 99; reset(); placeApple() end

function button(name, down)
  if not down then return end
  idle = 0
  if not alive then reset(); placeApple(); return end
  local d = ({up = {0, -1}, down = {0, 1}, left = {-1, 0}, right = {1, 0}})[name]
  if d and not (d[1] == -dir.x and d[2] == -dir.y) then nextDir = {x = d[1], y = d[2]} end
end

-- attract mode: head for the apple without crashing
local function autopilot()
  local h = snake[1]
  local best, bestD
  for _, d in ipairs({{1, 0}, {-1, 0}, {0, 1}, {0, -1}}) do
    local nx, ny = h.x + d[1], h.y + d[2]
    if not (d[1] == -dir.x and d[2] == -dir.y) and nx >= 0 and ny >= 0 and nx < GW and ny < GH and not occupied(nx, ny) then
      local dist = math.abs(nx - apple.x) + math.abs(ny - apple.y) + math.random() * 0.5
      if not bestD or dist < bestD then best, bestD = d, dist end
    end
  end
  if best then nextDir = {x = best[1], y = best[2]} end
end

local last = 0
function draw(t)
  local dt = t - last; last = t
  idle = idle + dt
  if alive then
    stepT = stepT + dt
    local speed = math.max(0.06, 0.16 - score * 0.004)
    while stepT >= speed and alive do
      stepT = stepT - speed
      if idle > 8 then autopilot() end
      dir = nextDir
      local h = snake[1]
      local nx, ny = h.x + dir.x, h.y + dir.y
      if nx < 0 or ny < 0 or nx >= GW or ny >= GH or occupied(nx, ny) then
        alive, deadT = false, t
        if score > best then best = score end
      else
        table.insert(snake, 1, {x = nx, y = ny})
        if nx == apple.x and ny == apple.y then score = score + 1; placeApple()
        else table.remove(snake) end
      end
    end
  elseif idle > 8 and t - deadT > 2.5 then
    reset(); placeApple()
  end

  clear()
  fillrect(apple.x * C, apple.y * C, C, C, 0xff2244)
  for i, s in ipairs(snake) do
    local c = alive and hsv(120 + i * 6, 0.8, 1 - math.min(0.6, i * 0.02)) or (math.floor(t * 4) % 2 == 0 and 0xff4444 or 0x441111)
    fillrect(s.x * C, s.y * C, C, C, c)
  end
  text(tostring(score), W - textwidth(tostring(score), "tiny") - 1, 0, 0x888888, "tiny")
  if not alive then
    fillrect(10, 9, 44, 14, 0x000000)
    rect(10, 9, 44, 14, 0xff4466)
    text("SCORE " .. score, 14, 11, 0xffffff, "tiny")
    text("BEST " .. best, 14, 17, 0xffcc66, "tiny")
  end
end
