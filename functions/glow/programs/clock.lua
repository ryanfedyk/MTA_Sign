-- name: Clock
-- about: A big clock with the date. Pick a color or rainbow.
-- params: {color = 0x66ccff, rainbow = false, hour24 = false}
local function pad(n) return n < 10 and ("0" .. n) or tostring(n) end
local DAYS = {"SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"}
local MONTHS = {"JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"}

function draw(t)
  clear()
  local n = now()
  local h = n.hour
  if not P.hour24 then h = h % 12; if h == 0 then h = 12 end end
  local hh = P.hour24 and pad(h) or tostring(h)
  local s = hh .. ":" .. pad(n.min)
  local w = textwidth(s, "digits")
  local x = math.floor((W - w) / 2)
  local c = P.color or 0x66ccff
  if P.rainbow then
    -- each character its own hue, drifting over time
    local cx = x
    for i = 1, #s do
      local ch = s:sub(i, i)
      local col = hsv((t * 40 + i * 30) % 360, 0.8, 1)
      if ch == ":" and n.sec % 2 == 1 then col = 0x000000 end
      cx = cx + text(ch, cx, 3, col, "digits") + 1
    end
  else
    local blink = (n.sec % 2 == 1)
    local cx = x
    for i = 1, #s do
      local ch = s:sub(i, i)
      cx = cx + text(ch, cx, 3, (ch == ":" and blink) and mix(c, 0, 0.8) or c, "digits") + 1
    end
  end
  local date = DAYS[n.wday + 1] .. " " .. MONTHS[n.month] .. " " .. n.day
  local dw = textwidth(date, "tiny")
  text(date, math.floor((W - dw) / 2), 22, mix(c, 0xffffff, 0.5), "tiny")
  -- seconds: a dot sweeping along the bottom
  local sx = math.floor(n.sec / 60 * W)
  fillrect(0, 31, W, 1, mix(c, 0, 0.85))
  pixel(sx, 31, 0xffffff)
end
