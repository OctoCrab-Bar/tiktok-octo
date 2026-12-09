# MD3 Expressive Badge Pack — Material Symbols Rounded (100 значков)

Набор из **100 векторных и растровых значков** (`512×512` SVG и PNG) в стиле **Material Design 3 Expressive**: скруглённая 10-лепестковая MD3-фигура в цвете `--md-primary-container` (`#484061 → #332d47`, без фона и внешней обводки) с официальными глифами **Google Material Symbols Rounded** (`#f0e9f6 → #d7cbe0`) внутри.

## Состав пака

- `svg/<slug>.svg` — 100 векторных SVG-значков на прозрачном фоне.
- `png/<slug>.png` — 100 растровых PNG `512×512` на прозрачном фоне.
- [`material_symbols_100.json`](./material_symbols_100.json) — локальный кэш векторных путей `Material Symbols Rounded` для офлайн-пересборки.
- [`preview.html`](./preview.html) — интерактивный просмотр всех 100 значков с поиском и переключателем тёмного/светлого фона.
- [`preview_grid.png`](./preview_grid.png) — общая сетка предпросмотра `10×10`.

## Перегенерация

```bash
python3 md3-badges-pack/build_badges_pack.py
```

Требуются Python 3 и `resvg` в `PATH`.

## Список значков (`01–100`)

|   № | Слаг                  | Material Symbol                    | Эмодзи | SVG                                                            | PNG (`512×512`)                                                |
| --: | --------------------- | ---------------------------------- | :----: | -------------------------------------------------------------- | -------------------------------------------------------------- |
|  01 | `01_code_brackets`    | `code-rounded`                     |   👨‍💻   | [`svg/01_code_brackets.svg`](./svg/01_code_brackets.svg)       | [`png/01_code_brackets.png`](./png/01_code_brackets.png)       |
|  02 | `02_terminal_window`  | `terminal-rounded`                 |   ⌨️   | [`svg/02_terminal_window.svg`](./svg/02_terminal_window.svg)   | [`png/02_terminal_window.png`](./png/02_terminal_window.png)   |
|  03 | `03_bug_radar`        | `bug-report-rounded`               |   🐛   | [`svg/03_bug_radar.svg`](./svg/03_bug_radar.svg)               | [`png/03_bug_radar.png`](./png/03_bug_radar.png)               |
|  04 | `04_gear_cog`         | `settings-rounded`                 |   ⚙️   | [`svg/04_gear_cog.svg`](./svg/04_gear_cog.svg)                 | [`png/04_gear_cog.png`](./png/04_gear_cog.png)                 |
|  05 | `05_puzzle_module`    | `extension-rounded`                |   🧩   | [`svg/05_puzzle_module.svg`](./svg/05_puzzle_module.svg)       | [`png/05_puzzle_module.png`](./png/05_puzzle_module.png)       |
|  06 | `06_rocket_launch`    | `rocket-launch-rounded`            |   🚀   | [`svg/06_rocket_launch.svg`](./svg/06_rocket_launch.svg)       | [`png/06_rocket_launch.png`](./png/06_rocket_launch.png)       |
|  07 | `07_terminal_bolt`    | `bolt-rounded`                     |   ⚡   | [`svg/07_terminal_bolt.svg`](./svg/07_terminal_bolt.svg)       | [`png/07_terminal_bolt.png`](./png/07_terminal_bolt.png)       |
|  08 | `08_magic_wand`       | `wand-stars-rounded`               |   🪄   | [`svg/08_magic_wand.svg`](./svg/08_magic_wand.svg)             | [`png/08_magic_wand.png`](./png/08_magic_wand.png)             |
|  09 | `09_heart_pulse`      | `ecg-heart`                        |   🤍   | [`svg/09_heart_pulse.svg`](./svg/09_heart_pulse.svg)           | [`png/09_heart_pulse.png`](./png/09_heart_pulse.png)           |
|  10 | `10_fire_streak`      | `local-fire-department-rounded`    |   🔥   | [`svg/10_fire_streak.svg`](./svg/10_fire_streak.svg)           | [`png/10_fire_streak.png`](./png/10_fire_streak.png)           |
|  11 | `11_star_shine`       | `star-rounded`                     |   ⭐   | [`svg/11_star_shine.svg`](./svg/11_star_shine.svg)             | [`png/11_star_shine.png`](./png/11_star_shine.png)             |
|  12 | `12_sparkle_burst`    | `auto-awesome-rounded`             |   ✨   | [`svg/12_sparkle_burst.svg`](./svg/12_sparkle_burst.svg)       | [`png/12_sparkle_burst.png`](./png/12_sparkle_burst.png)       |
|  13 | `13_thumbs_up`        | `thumb-up-rounded`                 |   👍   | [`svg/13_thumbs_up.svg`](./svg/13_thumbs_up.svg)               | [`png/13_thumbs_up.png`](./png/13_thumbs_up.png)               |
|  14 | `14_shield_check`     | `verified-user-rounded`            |   🛡️   | [`svg/14_shield_check.svg`](./svg/14_shield_check.svg)         | [`png/14_shield_check.png`](./png/14_shield_check.png)         |
|  15 | `15_check_pill`       | `check-circle-rounded`             |   ✅   | [`svg/15_check_pill.svg`](./svg/15_check_pill.svg)             | [`png/15_check_pill.png`](./png/15_check_pill.png)             |
|  16 | `16_alert_triangle`   | `warning-rounded`                  |   ⚠️   | [`svg/16_alert_triangle.svg`](./svg/16_alert_triangle.svg)     | [`png/16_alert_triangle.png`](./png/16_alert_triangle.png)     |
|  17 | `17_bell_notify`      | `notifications-active-rounded`     |   🔔   | [`svg/17_bell_notify.svg`](./svg/17_bell_notify.svg)           | [`png/17_bell_notify.png`](./png/17_bell_notify.png)           |
|  18 | `18_chat_typing`      | `sms-rounded`                      |   💬   | [`svg/18_chat_typing.svg`](./svg/18_chat_typing.svg)           | [`png/18_chat_typing.png`](./png/18_chat_typing.png)           |
|  19 | `19_megaphone_news`   | `campaign-rounded`                 |   📢   | [`svg/19_megaphone_news.svg`](./svg/19_megaphone_news.svg)     | [`png/19_megaphone_news.png`](./png/19_megaphone_news.png)     |
|  20 | `20_handshake_collab` | `handshake-rounded`                |   🤝   | [`svg/20_handshake_collab.svg`](./svg/20_handshake_collab.svg) | [`png/20_handshake_collab.png`](./png/20_handshake_collab.png) |
|  21 | `21_cpu_chip`         | `memory-rounded`                   |   🤖   | [`svg/21_cpu_chip.svg`](./svg/21_cpu_chip.svg)                 | [`png/21_cpu_chip.png`](./png/21_cpu_chip.png)                 |
|  22 | `22_git_branch`       | `account-tree-rounded`             |   🌿   | [`svg/22_git_branch.svg`](./svg/22_git_branch.svg)             | [`png/22_git_branch.png`](./png/22_git_branch.png)             |
|  23 | `23_wrench_build`     | `build-rounded`                    |   🔧   | [`svg/23_wrench_build.svg`](./svg/23_wrench_build.svg)         | [`png/23_wrench_build.png`](./png/23_wrench_build.png)         |
|  24 | `24_terminal_display` | `desktop-windows-rounded`          |   🖥️   | [`svg/24_terminal_display.svg`](./svg/24_terminal_display.svg) | [`png/24_terminal_display.png`](./png/24_terminal_display.png) |
|  25 | `25_database_stack`   | `database-rounded`                 |   🗄️   | [`svg/25_database_stack.svg`](./svg/25_database_stack.svg)     | [`png/25_database_stack.png`](./png/25_database_stack.png)     |
|  26 | `26_cloud_sync`       | `cloud-sync-rounded`               |   ☁️   | [`svg/26_cloud_sync.svg`](./svg/26_cloud_sync.svg)             | [`png/26_cloud_sync.png`](./png/26_cloud_sync.png)             |
|  27 | `27_key_access`       | `key-rounded`                      |   🔑   | [`svg/27_key_access.svg`](./svg/27_key_access.svg)             | [`png/27_key_access.png`](./png/27_key_access.png)             |
|  28 | `28_lock_secure`      | `lock-rounded`                     |   🔒   | [`svg/28_lock_secure.svg`](./svg/28_lock_secure.svg)           | [`png/28_lock_secure.png`](./png/28_lock_secure.png)           |
|  29 | `29_palette_brush`    | `palette-rounded`                  |   🎨   | [`svg/29_palette_brush.svg`](./svg/29_palette_brush.svg)       | [`png/29_palette_brush.png`](./png/29_palette_brush.png)       |
|  30 | `30_layers_stack`     | `layers-rounded`                   |   📚   | [`svg/30_layers_stack.svg`](./svg/30_layers_stack.svg)         | [`png/30_layers_stack.png`](./png/30_layers_stack.png)         |
|  31 | `31_eye_preview`      | `visibility-rounded`               |   👀   | [`svg/31_eye_preview.svg`](./svg/31_eye_preview.svg)           | [`png/31_eye_preview.png`](./png/31_eye_preview.png)           |
|  32 | `32_camera_snap`      | `photo-camera-rounded`             |   📸   | [`svg/32_camera_snap.svg`](./svg/32_camera_snap.svg)           | [`png/32_camera_snap.png`](./png/32_camera_snap.png)           |
|  33 | `33_play_capsule`     | `play-circle-rounded`              |   ▶️   | [`svg/33_play_capsule.svg`](./svg/33_play_capsule.svg)         | [`png/33_play_capsule.png`](./png/33_play_capsule.png)         |
|  34 | `34_music_note`       | `music-note-rounded`               |   🎵   | [`svg/34_music_note.svg`](./svg/34_music_note.svg)             | [`png/34_music_note.png`](./png/34_music_note.png)             |
|  35 | `35_sliders_tune`     | `tune-rounded`                     |   🎛️   | [`svg/35_sliders_tune.svg`](./svg/35_sliders_tune.svg)         | [`png/35_sliders_tune.png`](./png/35_sliders_tune.png)         |
|  36 | `36_crown_pro`        | `crown-rounded`                    |   👑   | [`svg/36_crown_pro.svg`](./svg/36_crown_pro.svg)               | [`png/36_crown_pro.png`](./png/36_crown_pro.png)               |
|  37 | `37_gem_diamond`      | `diamond-rounded`                  |   💎   | [`svg/37_gem_diamond.svg`](./svg/37_gem_diamond.svg)           | [`png/37_gem_diamond.png`](./png/37_gem_diamond.png)           |
|  38 | `38_trophy_winner`    | `trophy-rounded`                   |   🏆   | [`svg/38_trophy_winner.svg`](./svg/38_trophy_winner.svg)       | [`png/38_trophy_winner.png`](./png/38_trophy_winner.png)       |
|  39 | `39_medal_award`      | `award-star-rounded`               |   🏅   | [`svg/39_medal_award.svg`](./svg/39_medal_award.svg)           | [`png/39_medal_award.png`](./png/39_medal_award.png)           |
|  40 | `40_party_popper`     | `celebration-rounded`              |   🎉   | [`svg/40_party_popper.svg`](./svg/40_party_popper.svg)         | [`png/40_party_popper.png`](./png/40_party_popper.png)         |
|  41 | `41_clap_hands`       | `sign-language-rounded`            |   👏   | [`svg/41_clap_hands.svg`](./svg/41_clap_hands.svg)             | [`png/41_clap_hands.png`](./png/41_clap_hands.png)             |
|  42 | `42_smile_wink`       | `sentiment-satisfied-rounded`      |   😉   | [`svg/42_smile_wink.svg`](./svg/42_smile_wink.svg)             | [`png/42_smile_wink.png`](./png/42_smile_wink.png)             |
|  43 | `43_people_team`      | `group-rounded`                    |   👥   | [`svg/43_people_team.svg`](./svg/43_people_team.svg)           | [`png/43_people_team.png`](./png/43_people_team.png)           |
|  44 | `44_paper_plane`      | `send-rounded`                     |   ✈️   | [`svg/44_paper_plane.svg`](./svg/44_paper_plane.svg)           | [`png/44_paper_plane.png`](./png/44_paper_plane.png)           |
|  45 | `45_globe_web`        | `public-rounded`                   |   🌐   | [`svg/45_globe_web.svg`](./svg/45_globe_web.svg)               | [`png/45_globe_web.png`](./png/45_globe_web.png)               |
|  46 | `46_link_chain`       | `link-rounded`                     |   🔗   | [`svg/46_link_chain.svg`](./svg/46_link_chain.svg)             | [`png/46_link_chain.png`](./png/46_link_chain.png)             |
|  47 | `47_book_docs`        | `menu-book-rounded`                |   📖   | [`svg/47_book_docs.svg`](./svg/47_book_docs.svg)               | [`png/47_book_docs.png`](./png/47_book_docs.png)               |
|  48 | `48_folder_pack`      | `folder-rounded`                   |   📁   | [`svg/48_folder_pack.svg`](./svg/48_folder_pack.svg)           | [`png/48_folder_pack.png`](./png/48_folder_pack.png)           |
|  49 | `49_hourglass_soon`   | `hourglass-top-rounded`            |   ⏳   | [`svg/49_hourglass_soon.svg`](./svg/49_hourglass_soon.svg)     | [`png/49_hourglass_soon.png`](./png/49_hourglass_soon.png)     |
|  50 | `50_coffee_chill`     | `local-cafe-rounded`               |   ☕   | [`svg/50_coffee_chill.svg`](./svg/50_coffee_chill.svg)         | [`png/50_coffee_chill.png`](./png/50_coffee_chill.png)         |
|  51 | `51_gamepad`          | `sports-esports-rounded`           |   🎮   | [`svg/51_gamepad.svg`](./svg/51_gamepad.svg)                   | [`png/51_gamepad.png`](./png/51_gamepad.png)                   |
|  52 | `52_dice_roll`        | `casino-rounded`                   |   🎲   | [`svg/52_dice_roll.svg`](./svg/52_dice_roll.svg)               | [`png/52_dice_roll.png`](./png/52_dice_roll.png)               |
|  53 | `53_sword_clash`      | `swords-rounded`                   |   ⚔️   | [`svg/53_sword_clash.svg`](./svg/53_sword_clash.svg)           | [`png/53_sword_clash.png`](./png/53_sword_clash.png)           |
|  54 | `54_headset_mic`      | `headset-mic-rounded`              |   🎧   | [`svg/54_headset_mic.svg`](./svg/54_headset_mic.svg)           | [`png/54_headset_mic.png`](./png/54_headset_mic.png)           |
|  55 | `55_ghost_arcade`     | `smart-toy-rounded`                |   👻   | [`svg/55_ghost_arcade.svg`](./svg/55_ghost_arcade.svg)         | [`png/55_ghost_arcade.png`](./png/55_ghost_arcade.png)         |
|  56 | `56_joystick`         | `joystick-rounded`                 |   🕹️   | [`svg/56_joystick.svg`](./svg/56_joystick.svg)                 | [`png/56_joystick.png`](./png/56_joystick.png)                 |
|  57 | `57_skull_gg`         | `skull-rounded`                    |   💀   | [`svg/57_skull_gg.svg`](./svg/57_skull_gg.svg)                 | [`png/57_skull_gg.png`](./png/57_skull_gg.png)                 |
|  58 | `58_bomb_boom`        | `bomb-rounded`                     |   💣   | [`svg/58_bomb_boom.svg`](./svg/58_bomb_boom.svg)               | [`png/58_bomb_boom.png`](./png/58_bomb_boom.png)               |
|  59 | `59_sun_rays`         | `wb-sunny-rounded`                 |   ☀️   | [`svg/59_sun_rays.svg`](./svg/59_sun_rays.svg)                 | [`png/59_sun_rays.png`](./png/59_sun_rays.png)                 |
|  60 | `60_moon_crescent`    | `dark-mode-rounded`                |   🌙   | [`svg/60_moon_crescent.svg`](./svg/60_moon_crescent.svg)       | [`png/60_moon_crescent.png`](./png/60_moon_crescent.png)       |
|  61 | `61_rainbow_arc`      | `looks-rounded`                    |   🌈   | [`svg/61_rainbow_arc.svg`](./svg/61_rainbow_arc.svg)           | [`png/61_rainbow_arc.png`](./png/61_rainbow_arc.png)           |
|  62 | `62_snowflake`        | `ac-unit-rounded`                  |   ❄️   | [`svg/62_snowflake.svg`](./svg/62_snowflake.svg)               | [`png/62_snowflake.png`](./png/62_snowflake.png)               |
|  63 | `63_rain_cloud`       | `rainy-rounded`                    |   🌧️   | [`svg/63_rain_cloud.svg`](./svg/63_rain_cloud.svg)             | [`png/63_rain_cloud.png`](./png/63_rain_cloud.png)             |
|  64 | `64_leaf_eco`         | `eco-rounded`                      |   🍃   | [`svg/64_leaf_eco.svg`](./svg/64_leaf_eco.svg)                 | [`png/64_leaf_eco.png`](./png/64_leaf_eco.png)                 |
|  65 | `65_planet_saturn`    | `planet-rounded`                   |   🪐   | [`svg/65_planet_saturn.svg`](./svg/65_planet_saturn.svg)       | [`png/65_planet_saturn.png`](./png/65_planet_saturn.png)       |
|  66 | `66_tornado_spin`     | `tornado-rounded`                  |   🌪️   | [`svg/66_tornado_spin.svg`](./svg/66_tornado_spin.svg)         | [`png/66_tornado_spin.png`](./png/66_tornado_spin.png)         |
|  67 | `67_pizza_slice`      | `local-pizza-rounded`              |   🍕   | [`svg/67_pizza_slice.svg`](./svg/67_pizza_slice.svg)           | [`png/67_pizza_slice.png`](./png/67_pizza_slice.png)           |
|  68 | `68_burger`           | `lunch-dining-rounded`             |   🍔   | [`svg/68_burger.svg`](./svg/68_burger.svg)                     | [`png/68_burger.png`](./png/68_burger.png)                     |
|  69 | `69_donut_sweet`      | `donut-small-rounded`              |   🍩   | [`svg/69_donut_sweet.svg`](./svg/69_donut_sweet.svg)           | [`png/69_donut_sweet.png`](./png/69_donut_sweet.png)           |
|  70 | `70_cake_bday`        | `cake-rounded`                     |   🎂   | [`svg/70_cake_bday.svg`](./svg/70_cake_bday.svg)               | [`png/70_cake_bday.png`](./png/70_cake_bday.png)               |
|  71 | `71_ice_cream`        | `icecream-rounded`                 |   🍦   | [`svg/71_ice_cream.svg`](./svg/71_ice_cream.svg)               | [`png/71_ice_cream.png`](./png/71_ice_cream.png)               |
|  72 | `72_cocktail_party`   | `local-bar-rounded`                |   🍹   | [`svg/72_cocktail_party.svg`](./svg/72_cocktail_party.svg)     | [`png/72_cocktail_party.png`](./png/72_cocktail_party.png)     |
|  73 | `73_apple_fresh`      | `nutrition-rounded`                |   🍎   | [`svg/73_apple_fresh.svg`](./svg/73_apple_fresh.svg)           | [`png/73_apple_fresh.png`](./png/73_apple_fresh.png)           |
|  74 | `74_cookie_bite`      | `cookie-rounded`                   |   🍪   | [`svg/74_cookie_bite.svg`](./svg/74_cookie_bite.svg)           | [`png/74_cookie_bite.png`](./png/74_cookie_bite.png)           |
|  75 | `75_laugh_xd`         | `sentiment-very-satisfied-rounded` |   😂   | [`svg/75_laugh_xd.svg`](./svg/75_laugh_xd.svg)                 | [`png/75_laugh_xd.png`](./png/75_laugh_xd.png)                 |
|  76 | `76_heart_eyes`       | `heart-smile-rounded`              |   😍   | [`svg/76_heart_eyes.svg`](./svg/76_heart_eyes.svg)             | [`png/76_heart_eyes.png`](./png/76_heart_eyes.png)             |
|  77 | `77_cool_shades`      | `sentiment-excited-rounded`        |   😎   | [`svg/77_cool_shades.svg`](./svg/77_cool_shades.svg)           | [`png/77_cool_shades.png`](./png/77_cool_shades.png)           |
|  78 | `78_mind_blown`       | `explosion-rounded`                |   🤯   | [`svg/78_mind_blown.svg`](./svg/78_mind_blown.svg)             | [`png/78_mind_blown.png`](./png/78_mind_blown.png)             |
|  79 | `79_sleep_zzz`        | `bedtime-rounded`                  |   😴   | [`svg/79_sleep_zzz.svg`](./svg/79_sleep_zzz.svg)               | [`png/79_sleep_zzz.png`](./png/79_sleep_zzz.png)               |
|  80 | `80_peace_hand`       | `front-hand-rounded`               |   ✌️   | [`svg/80_peace_hand.svg`](./svg/80_peace_hand.svg)             | [`png/80_peace_hand.png`](./png/80_peace_hand.png)             |
|  81 | `81_wave_hello`       | `waving-hand-rounded`              |   👋   | [`svg/81_wave_hello.svg`](./svg/81_wave_hello.svg)             | [`png/81_wave_hello.png`](./png/81_wave_hello.png)             |
|  82 | `82_sparkles_love`    | `volunteer-activism-rounded`       |   💖   | [`svg/82_sparkles_love.svg`](./svg/82_sparkles_love.svg)       | [`png/82_sparkles_love.png`](./png/82_sparkles_love.png)       |
|  83 | `83_car_drive`        | `directions-car-rounded`           |   🚗   | [`svg/83_car_drive.svg`](./svg/83_car_drive.svg)               | [`png/83_car_drive.png`](./png/83_car_drive.png)               |
|  84 | `84_compass_nav`      | `explore-rounded`                  |   🧭   | [`svg/84_compass_nav.svg`](./svg/84_compass_nav.svg)           | [`png/84_compass_nav.png`](./png/84_compass_nav.png)           |
|  85 | `85_map_pin`          | `location-on-rounded`              |   📍   | [`svg/85_map_pin.svg`](./svg/85_map_pin.svg)                   | [`png/85_map_pin.png`](./png/85_map_pin.png)                   |
|  86 | `86_house_home`       | `home-rounded`                     |   🏠   | [`svg/86_house_home.svg`](./svg/86_house_home.svg)             | [`png/86_house_home.png`](./png/86_house_home.png)             |
|  87 | `87_backpack_trip`    | `backpack-rounded`                 |   🎒   | [`svg/87_backpack_trip.svg`](./svg/87_backpack_trip.svg)       | [`png/87_backpack_trip.png`](./png/87_backpack_trip.png)       |
|  88 | `88_umbrella`         | `umbrella-rounded`                 |   ☂️   | [`svg/88_umbrella.svg`](./svg/88_umbrella.svg)                 | [`png/88_umbrella.png`](./png/88_umbrella.png)                 |
|  89 | `89_anchor_sea`       | `anchor-rounded`                   |   ⚓   | [`svg/89_anchor_sea.svg`](./svg/89_anchor_sea.svg)             | [`png/89_anchor_sea.png`](./png/89_anchor_sea.png)             |
|  90 | `90_bicycle`          | `pedal-bike-rounded`               |   🚲   | [`svg/90_bicycle.svg`](./svg/90_bicycle.svg)                   | [`png/90_bicycle.png`](./png/90_bicycle.png)                   |
|  91 | `91_money_coin`       | `monetization-on-rounded`          |   🪙   | [`svg/91_money_coin.svg`](./svg/91_money_coin.svg)             | [`png/91_money_coin.png`](./png/91_money_coin.png)             |
|  92 | `92_chart_up`         | `trending-up-rounded`              |   📈   | [`svg/92_chart_up.svg`](./svg/92_chart_up.svg)                 | [`png/92_chart_up.png`](./png/92_chart_up.png)                 |
|  93 | `93_calendar_date`    | `calendar-month-rounded`           |   📅   | [`svg/93_calendar_date.svg`](./svg/93_calendar_date.svg)       | [`png/93_calendar_date.png`](./png/93_calendar_date.png)       |
|  94 | `94_clock_time`       | `schedule-rounded`                 |   ⏰   | [`svg/94_clock_time.svg`](./svg/94_clock_time.svg)             | [`png/94_clock_time.png`](./png/94_clock_time.png)             |
|  95 | `95_bulb_idea`        | `lightbulb-rounded`                |   💡   | [`svg/95_bulb_idea.svg`](./svg/95_bulb_idea.svg)               | [`png/95_bulb_idea.png`](./png/95_bulb_idea.png)               |
|  96 | `96_magnet_pull`      | `attractions-rounded`              |   🧲   | [`svg/96_magnet_pull.svg`](./svg/96_magnet_pull.svg)           | [`png/96_magnet_pull.png`](./png/96_magnet_pull.png)           |
|  97 | `97_cat_face`         | `sentiment-content-rounded`        |   🐱   | [`svg/97_cat_face.svg`](./svg/97_cat_face.svg)                 | [`png/97_cat_face.png`](./png/97_cat_face.png)                 |
|  98 | `98_paw_print`        | `pets-rounded`                     |   🐾   | [`svg/98_paw_print.svg`](./svg/98_paw_print.svg)               | [`png/98_paw_print.png`](./png/98_paw_print.png)               |
|  99 | `99_ufo_alien`        | `rocket-rounded`                   |   🛸   | [`svg/99_ufo_alien.svg`](./svg/99_ufo_alien.svg)               | [`png/99_ufo_alien.png`](./png/99_ufo_alien.png)               |
| 100 | `100_100_score`       | `military-tech-rounded`            |   💯   | [`svg/100_100_score.svg`](./svg/100_100_score.svg)             | [`png/100_100_score.png`](./png/100_100_score.png)             |
