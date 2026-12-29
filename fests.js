// Festivals, found by name in a show's venue line (or a series card's own name). First match wins.
(function (root) {
  const LIST = [
    ['Jazz Fest (New Orleans)', /jazz ?fest rewind|new orleans jazz (&|and) heritage|new orleans jazz ?fest|jazzfest.{0,20}new orleans/],
    ['Lockn\u2019', /lock.?n\b|lockn|lock in music/], ['SweetWater 420', /sweet ?water 420|420 fest/], ['The Peach', /peach (music )?fest/],
    ['DelFest', /delfest/], ['Grey Fox', /grey fox/], ['Telluride', /telluride (bluegrass|blues)/], ['High Sierra', /high sierra/], ['Summer Camp', /summer camp (music )?fest/],
    ['Electric Forest', /electric forest/], ['Hulaween', /hulaween/], ['All Good', /all good (music )?fest/], ['Gathering of the Vibes', /gathering of the vibes/], ['Mountain Jam', /mountain jam/],
    ['moe.down', /moe\.?down/], ['Camp Bisco', /camp bisco/], ['Ohana', /ohana fest|theohanafest/], ['XPoNential', /xponential/], ['Shorty Fest', /shorty ?fest/], ['Comes Alive', /comes? alive(?!!)/],
    ['Bonnaroo', /bonnaroo/], ['Coachella', /coachella/], ['Lollapalooza', /lollapalooza/], ['Outside Lands', /outside lands/], ['Austin City Limits Fest', /acl fest|austin city limits (music )?fest/], ['Woodstock', /woodstock/],
    ['Newport', /newport (folk|jazz)/], ['Farm Aid', /farm aid/], ['Glastonbury', /glastonbury/], ['Reading & Leeds', /reading fest|leeds fest|reading (and|&) leeds/], ['Isle of Wight', /isle of wight/], ['Download', /download fest/],
    ['Rock am Ring / im Park', /rock (am ring|im park)/], ['Wacken', /wacken/], ['Hellfest', /hellfest/], ['Graspop', /graspop/], ['Nova Rock', /nova ?rock/], ['Hurricane / Southside', /hurricane fest|southside fest/],
    ['Rock Werchter', /werchter/], ['Pukkelpop', /pukkelpop/], ['Pinkpop', /pinkpop/], ['Lowlands', /lowlands/], ['Tomorrowland', /tomorrowland/], ['Primavera Sound', /primavera sound/], ['Mad Cool', /mad cool/], ['NOS Alive', /nos alive/],
    ['Montreux Jazz', /montreux/], ['Roskilde', /roskilde/], ['Sziget', /sziget/], ['Pal\u00e9o', /pal[e\u00e9]o/], ['Open\u2019er', /open.?er fest/], ['Rock in Rio', /rock in rio/], ['Fuji Rock', /fuji rock/], ['Summer Sonic', /summer sonic/], ['Way Out West', /way out west/], ['Ultra', /ultra (music fest|miami|europe)/], ['EDC', /\bedc\b|electric daisy/]];
  const festOf = function (text) { const t = String(text).toLowerCase(), f = LIST.find(function (x) { return x[1].test(t); }); return f ? f[0] : ''; };
  if (typeof module === 'object') module.exports = festOf; else root.SRFest = festOf;
})(this);
