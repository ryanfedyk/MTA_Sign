-- name: Sand
-- about: Colorful sand that falls the way you tilt the sign. Press a button to pour more.
-- params: {}
local g = {}           -- g[y * W + x] = color or nil
local hue = 0
local pouring = 4      -- seconds of pouring left
local function idx(x, y) return y * W + x end
local function free(x, y) return x >= 0 and y >= 0 and x < W and y < H and not g[idx(x, y)] end

function button(name, down)
  if not down then return end
  if name == "b" or name == "board2" then g = {} end
  pouring = 3
end

local function gravity()
  local ax, ay = tilt()
  -- strongest direction wins; diagonal when both are strong
  local dx = math.abs(ax) > 0.35 and (ax > 0 and 1 or -1) or 0
  local dy = math.abs(ay) > 0.35 and (ay > 0 and 1 or -1) or 0
  if dx == 0 and dy == 0 then dy = 1 end
  return dx, dy
end

function draw(t)
  local dx, dy = gravity()
  if pouring > 0 then
    pouring = pouring - 1 / 30
    hue = (hue + 2) % 360
    for k = 1, 3 do
      local x = W // 2 + math.random(-2, 2)
      local y = dy >= 0 and 0 or H - 1
      if free(x, y) then g[idx(x, y)] = hsv(hue, 0.75, 1) end
    end
  end
  -- move grains, starting with the ones furthest along the fall direction
  local ys0, ys1, ysd = 0, H - 1, 1
  if dy > 0 then ys0, ys1, ysd = H - 1, 0, -1 end
  local xs0, xs1, xsd = 0, W - 1, 1
  if dx > 0 then xs0, xs1, xsd = W - 1, 0, -1 end
  local flip = math.random() < 0.5
  for y = ys0, ys1, ysd do
    for x = xs0, xs1, xsd do
      local c = g[idx(x, y)]
      if c then
        local nx, ny = x + dx, y + dy
        if free(nx, ny) then g[idx(x, y)] = nil; g[idx(nx, ny)] = c
        else
          -- slide sideways relative to gravity
          local ax, ay, bx, by
          if dx == 0 then ax, ay, bx, by = x - 1, ny, x + 1, ny
          elseif dy == 0 then ax, ay, bx, by = nx, y - 1, nx, y + 1
          else ax, ay, bx, by = nx, y, x, ny end
          if flip then ax, ay, bx, by = bx, by, ax, ay end
          if free(ax, ay) then g[idx(x, y)] = nil; g[idx(ax, ay)] = c
          elseif free(bx, by) then g[idx(x, y)] = nil; g[idx(bx, by)] = c end
        end
      end
    end
  end
  clear()
  for k, c in pairs(g) do pixel(k % W, k // W, c) end
end
