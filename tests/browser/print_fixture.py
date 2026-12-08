"""Synthetic print-page sample: never depends on a user's saved music list."""
from html import escape


def print_html():
    source = 'https://rateyourmusic.com/collection_p/FixtureUser/r3.5'
    rows = []
    for i in range(125):
        artist = 'Fixture Artist 0' if i == 0 else ('Fixture Artist A & Fixture Artist B' if i == 1 else f'Fixture Artist {i}')
        rows.append(f'<tr id="page_catalog_item_{i}"><td class="or_q_artist">{escape(artist)}</td>'
                    f'<td class="or_q_album"><a class="album" href="/release/album/fixture/album-{i}/">Fixture Album {i}</a></td>'
                    '<td class="or_q_rating">3.5</td></tr>')
    return (f'<!-- saved from url=({len(source):04d}){source} -->'
            '<!doctype html><html><head><title>FixtureUser music</title></head><body>'
            '<h3>FixtureUser\'s Music</h3><table class="mbgen"><tr>'
            '<th class="or_q_header"><a href="/collection/FixtureUser/r3.5,ss.a">Artist</a></th>'
            '<th class="or_q_header">Release</th><th class="or_q_header">Rating</th></tr>'
            + ''.join(rows) + '</table></body></html>')
