INSERT INTO daymark.feed (name, url, topic, priority) VALUES
    ('CBC World News', 'https://www.cbc.ca/webfeed/rss/rss-world', 'World', 2),
    ('Quanta Magazine', 'https://www.quantamagazine.org/feed/', 'Science', 1),
    ('PC Gamer', 'https://www.pcgamer.com/rss/', 'Culture', 1),
    ('Sky Sports Football', 'https://www.skysports.com/rss/11095', 'Sports', 1),
    ('The Verge', 'https://www.theverge.com/rss/index.xml', 'Technology', 1),
    ('Semafor', 'https://www.semafor.com/rss.xml', 'World', 2),
    ('Rest of World', 'https://restofworld.org/feed/latest/', 'Technology', 1),
    ('Grist', 'https://grist.org/feed/', 'Climate', 1)
ON CONFLICT (url) DO NOTHING;
