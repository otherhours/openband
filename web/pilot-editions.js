// Historical issues use original Openband copy. The references below are the underlying sources.
const sources = {
  hallyu: ['Victoria and Albert Museum', 'https://www.vam.ac.uk/exhibitions/hallyu-the-korean-wave'],
  temperature: ['NOAA', 'https://www.noaa.gov/news/earth-had-its-6th-warmest-august-on-record'],
  fed: ['Federal Reserve', 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20220921a.htm'],
  ice: ['National Snow and Ice Data Center', 'https://nsidc.org/news-analyses/news-stories/arctic-sea-ice-has-reached-minimum-extent-2022'],
  booker: ['The Booker Prizes', 'https://thebookerprizes.com/sites/default/files/2022-09/220906%20The%20Booker%20Prize%202022%20Shortlist%20announced%20-%20FOR%20IMMEDIATE%20RELEASE.pdf'],
  berlin: ['World Athletics', 'https://worldathletics.org/competition/calendar-results/results/7176618'],
  laver: ['Laver Cup', 'https://lavercup.com/news/2022/09/24/roger-federers-emotional-farewell-brings-down-the-house'],
  bank: ['Bank of England', 'https://www.bankofengland.co.uk/-/media/boe/files/monetary-policy-summary-and-minutes/2022/september-2022.pdf'],
  python: ['Python Software Foundation', 'https://www.python.org/downloads/release/python-3107/'],
  income: ['Bureau of Economic Analysis', 'https://www.bea.gov/news/2022/personal-income-and-outlays-august-2022-and-annual-update'],
  medicine: ['Nobel Assembly', 'https://www.nobelprize.org/prizes/medicine/2022/press-release/'],
  literature: ['Swedish Academy', 'https://www.nobelprize.org/prizes/literature/2022/press-release/'],
  charger: ['European Parliament', 'https://www.europarl.europa.eu/news/en/press-room/20220930IPR41928/long-awaited-common-charger-for-mobile-devices-will-be-a-reality-in-2024'],
  jobs: ['Bureau of Labor Statistics', 'https://www.bls.gov/news.release/archives/empsit_10072022.htm'],
  impact: ['NASA', 'https://www.nasa.gov/news-release/nasas-dart-mission-hits-asteroid-in-first-ever-planetary-defense-test/'],
  camera: ['NASA / Johns Hopkins APL', 'https://www.nasa.gov/solar-system/darts-final-images-prior-to-impact/'],
  plan: ['NASA Planetary Defense', 'https://assets.science.nasa.gov/content/dam/science/cds/researchers/nac/pac/2021/06-PDCO-L.Johnson_Tagged.pdf#page=10'],
  result: ['NASA', 'https://www.nasa.gov/news-release/nasa-confirms-dart-mission-impact-changed-asteroids-motion-in-space/'],
  plume: ['European Space Agency', 'https://www.esa.int/Science_Exploration/Space_Science/Webb/Webb_and_Hubble_capture_detailed_views_of_DART_impact'],
  jupiter: ['NASA Marshall', 'https://www.nasa.gov/blogs/watch-the-skies/2022/09/16/jupiter-to-reach-opposition-closest-approach-to-earth-in-59-years/'],
  artemis: ['NASA Artemis', 'https://www.nasa.gov/blogs/missions/2022/09/26/nasa-to-roll-artemis-i-rocket-and-spacecraft-back-to-vab-tonight/'],
  neptune: ['Webb science team', 'https://science.nasa.gov/asset/webb/neptune-close-up-nircam/'],
  europa: ['NASA Jet Propulsion Laboratory', 'https://www.jpl.nasa.gov/news/nasas-juno-shares-first-image-from-flyby-of-jupiters-moon-europa/'],
  europaPhoto: ['JPL Photojournal', 'https://www.jpl.nasa.gov/images/pia25330-first-image-of-europa-from-junos-close-flyby/'],
  starCamera: ['NASA Jet Propulsion Laboratory', 'https://www.jpl.nasa.gov/news/nasas-juno-gets-highest-resolution-close-up-of-jupiters-moon-europa/'],
  crew: ['NASA Space Station', 'https://www.nasa.gov/blogs/spacestation/2022/10/06/the-crew-5-astronauts-dock-to-the-space-station/'],
  mead: ['NASA Earth Observatory', 'https://science.nasa.gov/earth/earth-observatory/lake-mead-keeps-dropping-150111/'],
  landsat: ['Landsat Science', 'https://science.nasa.gov/missions/landsat/a-planetary-sage-landsat-at-50/'],
  bands: ['NASA Landsat', 'https://assets.science.nasa.gov/content/dam/science/missions/landsat/2022/03/Landsat_QuantifyChanges.pdf#page=16'],
  revisit: ['U.S. Geological Survey', 'https://pubs.usgs.gov/fs/2015/3081/fs20153081.pdf#page=2'],
};

const link = (key, label) => `<a href="${sources[key][1]}" target="_blank" rel="noopener noreferrer">${label}</a>`;
const guideURL = (globalThis.OpenbandOffline?.guide || '/pilot-dart-field-guide.pdf') + '#page=1';
const guide = `<a href="${guideURL}">Open the illustrated field guide (one page)</a>`;

function plainText(text) {
  let result = '';
  let depth = 0;
  for (const ch of text) {
    if (ch === '<') depth += 1;
    else if (ch === '>') depth = Math.max(0, depth - 1);
    else if (depth === 0) result += ch;
  }
  return result;
}

const articles = new Map();
function article(id, day, key, title, excerpt, sections, options = {}) {
  const [publisher, url] = sources[key];
  const body =
    sections.map(line => line.startsWith('## ') ? '<h2>' + line.slice(3) + '</h2>' : '<p>' + line + '</p>').join('') +
    '<p><small>Source · ' + link(key, publisher) + '</small></p>';
  const words = plainText(sections.join(' ')).trim().split(/\s+/).length;
  articles.set(id, {
    id, title, excerpt, day, published: day, publisher, url, domain: new URL(url).hostname,
    byline: 'Openband ' + (options.topic || 'Science').toLowerCase() + ' desk', reader_label: 'Openband source note · Based on ' + publisher,
    topic: options.topic || 'Science', image: '', full_text: true, body, preview: false,
    resolved: 1, paywalled: false, snapshot: null, archive_provider: null,
    minutes: Math.max(1, Math.ceil(words / 200)),
  });
}

article(101, '2022-09-27', 'impact', 'A spacecraft hits the smaller of two asteroids',
  'DART reached Dimorphos on Monday evening. Telescopes on Earth now have a different job: time the moonlet’s next laps around Didymos.', [
    'At 7:14 p.m. Eastern on September 26, mission control in Maryland confirmed the collision. The spacecraft had traveled for ten months to hit Dimorphos, a moonlet roughly 160 metres across. Its larger companion, Didymos, provided a reference point. Neither object threatened Earth.',
    'The final approach settled an engineering question. A spacecraft could distinguish the two objects and guide itself to the smaller one. Its single camera supplied the images for that last leg. The flight ended at the moment the effect of the collision began.',
    'What would count as success now? Measure how long Dimorphos takes to go around its companion. The system has a rhythm that astronomers had measured before impact. A lasting change in that rhythm would be evidence the spacecraft had altered the orbit.',
    'The pre-flight plan put those two measurements in different hands. DART would deliver the impact. Observers on Earth would time the orbit. ' + guide + ' or inspect ' + link('plan', 'the original mission diagram on page 10') + '.',
  ]);

article(102, '2022-09-27', 'camera', 'The camera’s last frame arrived unfinished',
  'One photograph contains the whole moonlet. Eleven seconds later the unfinished final frame covers a patch only about 16 metres wide.', [
    'Start about two and a half minutes from impact. Both asteroids still fit in the camera frame. The next useful landmark comes eleven seconds before impact, when the whole outline of Dimorphos fits for the last time. Its surface is taking over the view.',
    'Two seconds before arrival, the camera captures a complete patch roughly 31 metres wide. At one second, the patch is about half that wide. That last frame is incomplete because the collision interrupted transmission. An image ending halfway across the screen can itself tell you something about the instrument.',
    'There are two different scale changes here. The moonlet grows in the field of view because the camera is getting closer. The physical ground covered by a single frame shrinks for exactly the same reason. Read the time and the scale beside each frame before comparing the rocks.',
  ]);

article(103, '2022-09-27', 'plan', 'Why choose an asteroid with a moon?',
  'A second body turns an abstract question about deflection into an observable interval between passes.', [
    'If the target were alone, the experiment would need a way to detect a small change in its long journey around the Sun. A pair offers another clock. Dimorphos goes around Didymos, carrying a repeating signal with it.',
    'From Earth the two bodies can be difficult to separate. Their combined light still changes when one crosses the other or a shadow falls across it. The timing of those events can be compared from one cycle to the next. The orbital period is a quantity telescopes can measure on both sides of impact.',
    'The mission diagram shows the division of labor. The spacecraft crosses the moonlet’s path. A small companion camera can look back at the aftermath. Telescopes on Earth continue to observe after the spacecraft is gone. ' + guide + '.',
  ]);

article(104, '2022-09-26', 'artemis', 'The Moon rocket heads back indoors ahead of Ian',
  'NASA ordered the Artemis I rocket and Orion spacecraft back to the Vehicle Assembly Building as weather forecasts narrowed the options in Florida.', [
    'Rolling the rocket inland is a decision with a long lead time. The vehicle and its mobile launcher have to travel together. Waiting for complete certainty about the storm would leave less time to make the move.',
    'NASA’s September 26 update records the decision to begin that move in the evening. It offers a glimpse of what sets the schedule on a launch day when the rocket itself is ready to stand on the pad.',
  ], { topic: 'Technology' });

article(105, '2022-09-16', 'jupiter', 'Jupiter spends the whole night opposite the Sun',
  'The September 26 opposition coincided with Jupiter’s closest approach to Earth in 59 years.', [
    'Opposition is a piece of geometry you can see from home. The Sun sets on one horizon while the outer planet rises on the other. Halfway through the night Jupiter is high in the sky, and it lingers until sunrise.',
    'A close approach is a separate event. The two planets travel on ellipses, so a line through the Sun, Earth and Jupiter does not guarantee the shortest possible distance. This September the alignment and the unusually small separation happened close together.',
  ]);

article(106, '2022-09-21', 'neptune', 'Webb picks out Neptune’s narrow rings',
  'In infrared light, Neptune’s high clouds and thin rings stand out against the darker planet.', [
    'A blue planet in a visible-light photograph can look quite different through another instrument. Webb’s Near-Infrared Camera recorded sunlight at wavelengths our eyes cannot see. In this view methane absorbs much of the light returning from deeper in Neptune’s atmosphere.',
    'High clouds reflect sunlight before it travels through as much of the absorbing gas. That helps explain why bright spots stand out on the disk. Look just off the limb and the fine bright arcs of the rings become easier to distinguish.',
  ]);

article(107, '2022-07-22', 'mead', 'The shoreline you can read from space',
  'A field guide to two summer views of Lake Mead, twenty-two years apart. Start at the narrowest inlet and work your way back to the gauge.', [
    'There is a way to read two satellite images that makes change seem almost too obvious. Put the photographs side by side. Find the brightest patch. Decide what it means. At Lake Mead, try slowing that process down. The small differences at the ends of the lake’s long arms are better places to begin than the astonishing scale of the desert around them.',
    'NASA’s Earth Observatory paired a view from July 6, 2000, with one from July 3, 2022. Set aside, for a moment, what you already know about the reservoir. Imagine being handed the images without their captions. What could you establish from them alone? What would you still need someone standing at the water’s edge to measure?',
    '## Pick a point that stays put',
    'Choose a bend in the surrounding rock and follow the shape of the shore near it. A recognizable ridge works better than an isolated patch of light. The ridge gives you a fixed point as you switch between years. Once you can find it in both frames, compare the nearest inlet. A reach that connects to the wider water in one view can become dry land in the other. You are now comparing two observations of a particular place rather than two impressions of a large lake.',
    'Try describing the result in everyday language first. A finger of water used to reach up this valley. Now its tip is farther downhill. That statement names a location and a change that someone else could check. It is a much more useful starting point than guessing a percentage from the amount of blue on the screen.',
    '## A shoreline is a contour',
    'Think of the lake as a bowl with an irregular rim. If you lower the water by a hand’s breadth, what appears on the side of the bowl? With straight, steep sides the new shoreline is nearly beneath the old one. Tip the side gently and the horizontal distance becomes much larger. The same fall in water level produces two very different movements on a map.',
    'That is why a map of the lake can change dramatically in one inlet while another looks almost untouched. In the broad and shallow parts, a newly exposed band of ground can stretch away from the former shore. Against a cliff the retreat may be hard to see from overhead. Both belong to the same body of water. You need the underwater shape of the basin to turn an outline into a quantity of water.',
    'A height gauge answers a question the satellite cannot answer from the outline alone. It tells you the elevation of the surface at a given time. The image adds the information the gauge leaves out. It shows where that elevation puts the edge of the water along miles of branching shoreline. Put the number and the outline together and you begin to understand what a change in a reservoir means for a particular cove.',
    '## Find out what the camera measured',
    'Calling a satellite scene a photograph is convenient. It can also encourage you to read color too literally. The instruments gather measurements in several bands of light. To make a picture, someone chooses which of those bands will drive the red, green and blue channels on your screen. The choices are part of the evidence. Two perfectly legitimate pictures of the same place can use different colors to answer different questions.',
    'NASA’s ' + link('bands', 'guide to Landsat bands') + ' gives an example using light in two infrared ranges and a visible green band. Once those channels are assigned to the screen, a red patch has a particular technical meaning. Change the assignment and a red patch can mean something else. The legend belongs beside the image when you interpret it. Compare the boundary of a feature before comparing its hue.',
    '## Check the time as well as the place',
    'The two Lake Mead views were both acquired in early July. That is a good first match. You would hesitate to compare a lake behind a wall of winter cloud with a lake in a clear summer sky. Summer with summer still leaves a gap of twenty-two years, though. The pair tells you about the two ends of that interval. Nothing in a two-frame sequence requires the intervening line to be straight.',
    'If you want to know whether the decline was gradual or punctuated by recoveries, ask for more observations. That is the quieter achievement of a satellite program that keeps returning to the same places. A photograph can capture the moment you happened to look. A series recorded before you knew what you would ask gives you a chance to go back and test a different explanation. The ' + link('revisit', 'USGS description of the Landsat orbits') + ' shows how a regular return makes that kind of comparison possible.',
    '## Bring the view back to the ground',
    'Suppose your interest is practical. Will I still be able to launch a boat at this inlet? You would start with the changing shore, then look for the ramp, access road and slope. A map at reservoir scale might tell you which part of shore to investigate. It would be a poor substitute for a current observation of conditions at the ramp. A good map narrows the next question until somebody can actually answer it.',
    'Return to the little inlet you chose at the start. You can now say where the change occurred, distinguish a retreating shoreline from a water-level measurement, and identify the missing observations that would let you go further. None of that required making a dramatic claim about a single pixel. It required looking at the same stretch of ground twice and keeping track of exactly what each look could tell you.',
  ], { topic: 'Climate', feature: true });

article(201, '2022-09-29', 'europa', 'A close pass brings Europa’s broken ice into view',
  'Juno came within 352 kilometres of Jupiter’s icy moon. Its new image catches an equatorial landscape near the boundary between night and day.', [
    'Juno skimmed Europa on September 29. At closest approach its distance above the surface was roughly 352 kilometres. No spacecraft had brought a camera this close since Galileo in 2000.',
    'The new picture covers part of Annwn Regio. The low Sun picks out relief in the ice, including ridges, troughs and blocks that throw long shadows. Those shadows help a viewer read a surface that might otherwise look like a dense collection of lines.',
    'For people making a geological map, a close pass fills a particular gap. A new image can replace a patch previously known at lower resolution. It can also be set beside an older observation to ask whether a familiar feature has changed. Matching the illumination and viewing direction is part of making that comparison fairly.',
  ]);

article(202, '2022-09-29', 'europaPhoto', 'Read the shadows near Europa’s evening edge',
  'A low Sun gives a small ridge a long shadow. That makes the edge of the daylit disk a particularly good place to look for relief.', [
    'Imagine looking down at a sheet of white paper. Seen under overhead light, a small crease almost disappears. Move the lamp to the side and a ridge suddenly develops a bright edge and a long, dark neighbor. The terrain in the JunoCam frame benefits from the same geometry.',
    'The Photojournal caption locates the scene north of the equator, near the division between daylight and darkness. Look for bright and dark pairs that travel together across several neighboring pixels. That relationship says more about relief than the shade of any one spot.',
    'The camera recorded sunlight on the surface. A striking ridge can therefore tell you where to aim the next geological question. By itself, it is no measurement of the depth of the ocean thought to lie under the ice.',
  ]);

article(301, '2022-10-11', 'result', 'The asteroid finishes a lap 32 minutes sooner',
  'NASA’s first post-impact measurement puts Dimorphos’s orbit at 11 hours 23 minutes. Before the collision it took 11 hours 55 minutes.', [
    'The September impact report left the most important number blank. On October 11, NASA filled it in. Before DART hit, Dimorphos needed 715 minutes to go around Didymos. Afterward, the first reported estimate was 683 minutes.',
    'The difference is 32 minutes, with an uncertainty of about two minutes in this initial result. The quantity being timed is one circuit of the smaller asteroid around its companion. It is easy to misread a shortened orbital period as a time by which the moonlet arrived at a destination. The change repeats from one orbit to the next.',
    'That repetition is what makes the observation useful. A difference too small to recognize at a glance can accumulate into a clear shift in the timing of recurring events. Observations from Earth continued after the pictures of the collision had finished arriving.',
    'One number remains a different problem. How much momentum did the spacecraft transfer through the collision, and how much did the departing debris add? The measured period anchors that investigation. It does not by itself say that another object with a different structure would respond identically.',
  ]);

article(302, '2022-09-29', 'plume', 'Two space telescopes watch the debris expand',
  'Hubble and Webb observed the same target together. Their observations record the changing plume in different wavelengths.', [
    'Step away from the orbital clock and look at the material that left the surface. The Hubble and Webb teams arranged to observe the same target at the time of impact. One observatory could record visible light while the other observed in infrared.',
    'A view of the debris can tell you where scattered material is going and how the cloud changes shape. Observations in different wavelengths can help investigators explore its particles. That is a different question from how fast the moonlet now goes around its companion.',
    'A bright plume made the impact conspicuous. Timing the orbit took additional observations. The two lines of evidence together give the collision both a visible aftermath and a measurable dynamical result.',
  ]);

article(303, '2022-10-06', 'crew', 'Four new crew members arrive at the station',
  'Endurance brought Nicole Mann, Josh Cassada, Koichi Wakata and Anna Kikina to the International Space Station.', [
    'The docking brought Crew-5 to the station on October 6. For the handover the two crews overlap, temporarily raising the number of people aboard to eleven.',
    'Docking and moving in are separate milestones. After the spacecraft connects to the station, crews prepare to open the hatches and join their colleagues. The overlap gives the outgoing and incoming crews time together before the return flight.',
  ], { topic: 'Technology' });

article(304, '2022-10-05', 'starCamera', 'A navigation camera finds fresh detail on Europa',
  'Juno’s star camera captured faintly lit terrain on Europa using light reflected from Jupiter.', [
    'A camera meant to help a spacecraft find its orientation can be valuable when the subject is dark. Juno’s Stellar Reference Unit can work with very little light. During the Europa pass, it looked at terrain on the moon’s night side.',
    'Sunlight reflected off Jupiter supplied the illumination. The image shows fine lines and ridges in the ice, along with a large feature the team likened to a musical note. It adds a different view to the daylit pictures returned from the same encounter.',
  ]);


article(108, '2022-09-21', 'fed', 'The Fed raises its benchmark rate above 3 percent',
  'Another rate increase brings the US target range to 3–3.25 percent as the central bank wrestles with inflation.', [
    'At its September meeting the Federal Reserve raised the target for overnight lending between banks. The range matters beyond that market because it influences the cost of borrowing for households and businesses.',
    'The committee described a US economy pulling in different directions. Hiring remained strong while spending and production were growing slowly. The statement signaled further rate increases and left their size for later meetings.',
  ], { topic: 'Business' });

article(109, '2022-09-22', 'ice', 'Arctic sea ice reaches its late-summer low',
  'Satellite observations put the preliminary September minimum at 4.67 million square kilometres, tied for tenth lowest in the record.', [
    'On a map of the Arctic Ocean, the ice edge creeps back each summer before expanding in autumn. Scientists tracking the 2022 melt provisionally put the turning point on September 18.',
    'The measurement describes the extent of ocean covered by ice. It leaves another question open: how thick was the ice that survived the summer? The record also gives a longer perspective. All sixteen of its smallest annual minima had occurred in the most recent sixteen years.',
  ], { topic: 'Climate' });

article(110, '2022-09-06', 'booker', 'Six novels make the Booker shortlist',
  'A Sri Lankan murder mystery and a short Irish novel about a town keeping a secret sit side by side on this year’s list.', [
    'The six finalists offer very different starting points for a reader. Claire Keegan’s Small Things Like These follows an Irish community and its silences. Shehan Karunatilaka’s The Seven Moons of Maali Almeida gives its investigation to a dead photographer.',
    'The other four books are Percival Everett’s The Trees, NoViolet Bulawayo’s Glory, Alan Garner’s Treacle Walker and Elizabeth Strout’s Oh William! The shortlist is a useful reading list even before the judges pick a winner.',
  ], { topic: 'Culture' });

article(111, '2022-09-25', 'berlin', 'Kipchoge runs Berlin in two hours, one minute and nine seconds',
  'Across 42.195 kilometres, Eliud Kipchoge averaged under three minutes per kilometre.', [
    'The men’s result sheet from Berlin begins with a striking set of digits: 2:01:09. Converting the finish time into a kilometre split gives a little over two minutes and fifty-two seconds.',
    'That average is a way of grasping the distance. Imagine holding it to the first kilometre marker, then having to do it forty-one more times with another 195 metres left at the end.',
  ], { topic: 'Sports' });

article(112, '2022-09-24', 'laver', 'Federer plays his last match on Nadal’s side of the net',
  'London saw the longtime rivals pair up in doubles. The deciding tiebreak went to Jack Sock and Frances Tiafoe, 11–9.', [
    'For Roger Federer’s farewell, the opponent who once stood between him and so many titles was his partner. Federer and Rafael Nadal took the opening set 6–4 before the American pair forced a deciding match tiebreak.',
    'Federer and Nadal had a match point. Sock and Tiafoe came back to win, leaving a close loss on the scorecard for an evening remembered for the two players sitting together afterward.',
  ], { topic: 'Sports' });

article(113, '2022-09-22', 'bank', 'Nine central bankers agree on direction, split three ways on distance',
  'Every member of Britain’s rate-setting committee wanted a rise. The votes divided over just how far to go.', [
    'Five members backed a half-point increase to 2.25 percent. Three wanted a three-quarter-point rise and one argued for a quarter point. Looking only at the final rate hides the range of judgments in the room.',
    'The bank’s minutes put household purchasing power alongside wholesale gas prices and inflation. Readers looking for the debate behind the headline rate can start with that vote.',
  ], { topic: 'Business' });

article(114, '2022-09-06', 'python', 'When two lists disagree, Python can tell you',
  'The Python 3.10 release notes highlight a small option that makes an everyday programming mistake easier to spot.', [
    'Say you have a list of runners and a second list of finishing times. Python’s zip function pairs each runner with a time. Normally it stops when the shorter list runs out, leaving you with no warning that a row went missing.',
    'With strict mode enabled, mismatched lengths raise an error. The feature arrived with the 3.10 series and appears in the notes accompanying its September maintenance release.',
  ], { topic: 'Technology' });

article(115, '2022-09-24', 'hallyu', 'London’s V&A opens its doors to the Korean Wave',
  'K-pop costumes, film props and a dance challenge share a gallery in a new exhibition about South Korean popular culture.', [
    'A stage outfit in a glass case tells you how a performer wanted to look. Trying the choreography gives you another piece of the performance. Hallyu!, which opened on September 24, makes room for both.',
    'The exhibition follows the connections between music, film, television, beauty and fashion. Fans are part of that story too: a dance or costume can travel far beyond the audience that first saw it.',
  ], { topic: 'Culture' });

article(116, '2022-09-14', 'temperature', 'How warm was August? NOAA puts the month in a 143-year record',
  'The global average placed sixth among Augusts in NOAA’s September analysis. That ranking combines temperatures over land and ocean.', [
    'A thermometer records the air at one place. NOAA’s monthly measure gathers observations into a global picture and compares August with the same month in earlier years.',
    'A local cold spell can coexist with an unusually warm world average. They describe different areas. The global figure is most useful alongside the map of where temperatures departed from their usual range.',
  ], { topic: 'Climate' });

article(204, '2022-09-30', 'income', 'US households spent more in August',
  'Spending rose 0.4 percent from July, according to the first August figures. Personal income rose 0.3 percent.', [
    'The Bureau of Economic Analysis tallies what Americans receive and what they spend in a monthly report. Its first August estimate put the rise in spending at $67.5 billion.',
    'Both figures are changes in current dollars. Prices matter when interpreting them: a household can spend more at the checkout while taking home the same basket of goods. The report separately tracks inflation-adjusted spending.',
  ], { topic: 'Business' });

article(205, '2022-10-03', 'medicine', 'A finger bone helped rewrite the human family tree',
  'The medicine Nobel goes to Svante Pääbo for research into our extinct relatives. One small Siberian bone supplied an unexpected branch.', [
    'A tiny finger bone from Denisova Cave held an extraordinary clue. Its DNA revealed a group distinct from both Neanderthals and modern humans. The discovery gave researchers a name and a new branch to investigate: the Denisovans.',
    'Pääbo and his colleagues also assembled a Neanderthal genome. Comparisons with people living today revealed that these lineages had met and had children together. Evidence of that contact survives in human DNA.',
  ]);

article(305, '2022-10-06', 'literature', 'Annie Ernaux wins the literature Nobel',
  'The Swedish Academy recognizes a French writer who uses her own memories to examine the social worlds that shaped them.', [
    'Annie Ernaux draws on her life and the lives of people around her. The prize announcement singles out the way her work traces social pressures through what might first appear to be a private memory.',
    'That opens up a way into her books. Follow one domestic detail and ask who can afford it, who is expected to look after it, and who gets to remember it differently.',
  ], { topic: 'Culture' });

article(306, '2022-10-04', 'charger', 'Europe’s common charger clears a parliamentary vote',
  'The European Parliament backed a USB-C requirement for new phones and other portable electronics sold in the EU.', [
    'A drawer full of aging charging cables helps explain the appeal. The measure passed by Parliament would give several categories of new devices the same charging port and let buyers choose whether to purchase a charger.',
    'The date matters to shoppers. Parliament’s vote was a legislative step toward rules for future products. A phone already on a shop shelf did not change overnight.',
  ], { topic: 'Technology' });

article(307, '2022-10-07', 'jobs', 'US payrolls add 263,000 jobs in September',
  'September’s initial jobs report puts unemployment at 3.5 percent. The two headline figures come from different surveys.', [
    'The monthly tally of payroll jobs asks employers how many positions are on their books. A separate survey asks people whether they are working or looking for a job. The two numbers answer related questions from different sides of the workplace.',
    'The Bureau of Labor Statistics reported 263,000 additional nonfarm payroll jobs. Leisure and hospitality and health care were among the industries adding workers.',
  ], { topic: 'Business' });

// The edition carries a short catalogue entry. Load the complete six-part
// reading only when the reader opens it, or use the bundled offline copy.
articles.set(203, {
  id: 203, day: '2022-10-03', published: '1831', topic: 'Culture',
  title: 'Frankenstein, from the Arctic letters to Geneva',
  excerpt: 'An Arctic explorer writes home before Victor Frankenstein begins his own account. Read Walton’s four letters and the first two chapters.',
  byline: 'Mary Wollstonecraft Shelley', author: 'Mary Wollstonecraft Shelley',
  publisher: 'Project Gutenberg', domain: 'gutenberg.org', url: 'https://www.gutenberg.org/ebooks/84',
  image: '', full_text: true, body: '', preview: false, resolved: 1, paywalled: false,
  snapshot: null, archive_provider: null, minutes: 48,
  reader_label: 'Frankenstein · Revised edition, 1831',
});

async function literarySelection() {
  const { chapters } = globalThis.OpenbandOffline?.classic || await import('./pilot-frankenstein.js');
  const escapeText = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const parts = chapters.map(({ title, paragraphs }) => '<h2>' + escapeText(title) + '</h2>' +
    paragraphs.map(p => '<p>' + escapeText(p) + '</p>').join(''));
  return '<p><em>Mary Wollstonecraft Shelley · Revised edition, 1831</em></p>' + parts.join('') +
    '<p><small>Source · <a href="https://www.gutenberg.org/ebooks/84" rel="noopener noreferrer" target="_blank">Project Gutenberg, book 84</a></small></p>';
}

const story = (id, thread_id, articleId, extra = {}) => ({ id, thread_id, articleId, ...extra });
const angle = (id, role, question, contribution) => ({ id, role, question, contribution });

export const paper = {
  articles,
  literarySelection,
  discovery: [104, 105, 106, 108, 109, 110, 111, 112, 113, 114, 115, 116, 204, 205, 303, 304, 305, 306, 307],
  editions: {
    '2022-09-27': {
      stories: [
        story(11, 1, 101, { title: 'DART hits its asteroid. Now Earth has to listen.', coverage: [
          angle(101, 'Mission report', 'What happened at impact?', 'The mission team separates the successful collision from the orbit measurement still to come.'),
          angle(102, 'Camera record', 'What could the spacecraft see at the end?', 'Four views put a time and a scale on the last minutes of the approach.'),
          angle(103, 'Field guide', 'How do you measure a push from Earth?', 'The original mission design explains why the team chose an asteroid with a moon.'),
        ], evidence: [
          { title: 'How to read the DART experiment', publisher: 'Openband · Illustrated field guide', page: 1, url: guideURL },
          { title: 'The original mission diagram', publisher: 'NASA Planetary Defense', page: 10, url: sources.plan[1] },
        ] }),
        story(15, 7, 108), story(16, 8, 109), story(17, 9, 110), story(18, 10, 111),
      ],
      feature: { id: 107, reason: 'Two summer images turn a familiar reservoir into a lesson in reading a changing landscape.' },
    },
    '2022-10-03': {
      stories: [story(21, 5, 201, { coverage: [
        angle(201, 'Mission report', 'What did this flyby bring into view?', 'The flight team locates the observation and sets it beside the earlier Galileo pass.'),
        angle(202, 'Image guide', 'Why look where the shadows are longest?', 'Read the ridges and troughs using the geometry of a low Sun.'),
      ] }), story(22, 11, 204), story(23, 12, 205), story(24, 13, 112)],
      feature: { id: 203, reason: 'Spend the quieter edition with an Arctic explorer and the stranger his crew pulls aboard.' },
    },
    '2022-10-12': {
      stories: [
        story(31, 1, 301, { coverage: [
          angle(301, 'Measurement', 'What changed after the collision?', 'Compare the two reported orbital periods and the uncertainty on their difference.'),
          angle(302, 'Telescope observations', 'What happened to the material that flew off?', 'Two observatories follow the debris at different wavelengths.'),
          angle(103, 'Background', 'Why was this change measurable?', 'Return to the original design and the clock built into a two-body system.'),
        ] }),
        story(32, 5, 304), story(34, 14, 306), story(35, 15, 305), story(36, 16, 307),
      ],
      feature: null,
    },
  },
  threads: {
    7: 'Federal Reserve rate decisions', 8: 'Arctic summer sea ice', 9: 'The Booker shortlist',
    10: 'The Berlin Marathon', 11: 'US consumer spending', 12: 'Ancient DNA',
    13: 'Federer’s farewell', 14: 'Europe’s common charger', 15: 'The literature Nobel', 16: 'US employment',
    1: 'DART and the orbit of Dimorphos', 2: 'Artemis I launch preparations',
    3: 'Jupiter at opposition', 4: 'Webb observes Neptune', 5: 'Juno at Europa', 6: 'Crew-5 aboard the space station',
  },
};
