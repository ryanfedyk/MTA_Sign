-- name: Weather
-- about: Today's weather with a little animated picture.
-- params: {}
-- WMO weather codes -> kind of picture
local function kind(code)
  if code == nil then return "cloud" end
  if code <= 1 then return "sun" end
  if code <= 3 then return "partly" end
  if code <= 48 then return "fog" end
  if code <= 67 or (code >= 80 and code <= 82) then return "rain" end
  if code <= 77 or code == 85 or code == 86 then return "snow" end
  return "storm"
end

local function sun(x, y, t)
  for i = 0, 7 do
    local a = i * math.pi / 4 + t * 0.6
    local r1, r2 = 8, 10 + math.sin(t * 3 + i) * 0.8
    line(x + math.cos(a) * r1, y + math.sin(a) * r1, x + math.cos(a) * r2, y + math.sin(a) * r2, 0xffcc00)
  end
  fillcircle(x, y, 6, 0xffaa00)
  fillcircle(x - 1, y - 1, 4, 0xffdd33)
end
local function moon(x, y)
  fillcircle(x, y, 7, 0xfff3b0)
  fillcircle(x + 4, y - 3, 6, 0x000000)
end
local function cloud(x, y, c)
  fillcircle(x - 5, y + 1, 4, c)
  fillcircle(x, y - 2, 5, c)
  fillcircle(x + 5, y + 1, 4, c)
  fillrect(x - 9, y + 1, 19, 4, c)
end

function setup()
  drops = {}
  for i = 1, 14 do drops[i] = {x = math.random(2, 26), y = math.random(0, 31), v = math.random(10, 16)} end
end

function draw(t)
  clear()
  local w = weather()
  local k = w and kind(w.code) or "cloud"
  local day = (w == nil) or w.day
  local cx, cy = 14, 13
  if k == "sun" then
    if day then sun(cx, cy, t) else moon(cx, cy) end
  elseif k == "partly" then
    if day then sun(cx - 3, cy - 3, t) else moon(cx - 3, cy - 4) end
    cloud(cx + 2 + math.sin(t) * 1.5, cy + 3, 0xdde6ee)
  elseif k == "fog" then
    for i = 0, 4 do fillrect(3 + ((i * 5 + math.floor(t * 4)) % 6), 6 + i * 4, 20, 2, 0x8899aa) end
  else
    -- rain / snow / storm: falling drops below a cloud
    for _, d in ipairs(drops) do
      d.y = d.y + d.v * (1 / 30) * (k == "snow" and 0.4 or 1.4)
      if d.y > 31 then d.y = 12; d.x = math.random(3, 25) end
      if d.y > 14 then
        if k == "snow" then pixel(d.x + math.sin(t * 2 + d.v), d.y, 0xffffff)
        else line(d.x, d.y, d.x - 1, d.y + 2, 0x4499ff) end
      end
    end
    cloud(cx, 9, k == "storm" and 0x778899 or 0xc0cad4)
    if k == "storm" and (math.floor(t * 2) % 5 == 0) then
      line(cx, 14, cx - 3, 20, 0xffff66); line(cx - 3, 20, cx + 1, 20, 0xffff66); line(cx + 1, 20, cx - 2, 27, 0xffff66)
    end
  end
  if not w then
    text("...", 36, 10, 0x888888)
    return
  end
  local temp = tostring(math.floor(w.temp + 0.5))
  local tw = text(temp, 31, 2, 0xffffff, "digits")
  -- degree sign
  circle(31 + tw + 1, 3, 1, 0xffffff)
  text(w.desc, 31, 20, 0x99ccff, "tiny")
  text("H" .. math.floor(w.hi + 0.5) .. " L" .. math.floor(w.lo + 0.5), 31, 27, 0x888888, "tiny")
end
