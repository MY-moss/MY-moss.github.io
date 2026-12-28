"""Real homepage, real buttons, isolated Chrome profile; requires local ChromeDriver."""
import json
import time
import urllib.error
import urllib.request
from contextlib import suppress

DRIVER = 'http://127.0.0.1:9515'
GAME = 'http://127.0.0.1:4313/'
ELEMENT = 'element-6066-11e4-a52e-4f735466cecf'


def request(url, method='GET', data=None):
    body = None if data is None else json.dumps(data).encode()
    req = urllib.request.Request(url, body, method=method,
                                 headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return json.load(response)['value']
    except urllib.error.HTTPError as exc:
        raise RuntimeError(exc.read().decode()) from exc


def wait_ready(url):
    for _ in range(80):
        try:
            with urllib.request.urlopen(url, timeout=1):
                return
        except OSError:
            time.sleep(0.25)
    raise RuntimeError('Not ready: ' + url)


def main():
    wait_ready(GAME)
    wait_ready(DRIVER + '/status')
    sid = request(DRIVER + '/session', 'POST', {'capabilities': {'alwaysMatch': {
        'browserName': 'chrome', 'goog:chromeOptions': {'args': [
            '--headless=new', '--disable-dev-shm-usage', '--window-size=1280,900']}}}})['sessionId']
    session = DRIVER + '/session/' + sid

    def post(path, data=None):
        return request(session + path, 'POST', data or {})

    def js(script, *args):
        return post('/execute/sync', {'script': script, 'args': args})

    def click(selector):
        el = post('/element', {'using': 'css selector', 'value': selector})[ELEMENT]
        post('/element/' + el + '/click')

    try:
        post('/url', {'url': GAME})
        post('/timeouts', {'implicit': 3000})
        # Seed two valid players and one parseable slot with incompatible old data.
        zero, one, bad = js("""
            localStorage.setItem('shangan_tut_done','1');
            const fresh = new GameEngine().getState();
            fresh.phase = 'attrs';
            const rows = ['留存零号', '继续一号', '破损二号'].map((name, i) => {
                const st = JSON.parse(JSON.stringify(fresh));
                st.player.name = name;
                if(i === 2) st.player.contacts = 'invalid';
                const raw = JSON.stringify(st);
                localStorage.setItem(engine.getSaveKey(i), raw);
                return raw;
            });
            return rows;
        """)
        post('/refresh')  # real pagehide/beforeunload, before any game is opened
        snapshot = 'return [0,1,2].map(i=>localStorage.getItem(engine.getSaveKey(i)));'
        assert js(snapshot) == [zero, one, bad], 'unopened homepage overwrote a save'
        click('[onclick="App.loadGame(2)"]')
        assert js('return [App.currentSlot||0,engine.currentSaveSlot||0]') == [0,0]
        assert js(snapshot) == [zero, one, bad], 'failed load changed save bytes'
        click('[onclick="App.loadGame(1)"]')
        assert js('return [App.currentSlot,engine.currentSaveSlot,engine.getPlayer().name]') == [1,1,'继续一号']
        js("engine.getPlayer().name = '续玩中';")
        post('/refresh')
        a, b, c = js(snapshot)
        assert a == zero and c == bad and json.loads(b)['player']['name'] == '续玩中'

        # An empty slot shown in this tab can be populated in another tab before the click.
        js("localStorage.removeItem(engine.getSaveKey(2));App.render();")
        js("localStorage.setItem(engine.getSaveKey(2),'{broken');")
        click('[onclick="App.useSlot(2)"]')
        assert js(snapshot)[2] == '{broken', 'stale empty-slot click deleted data'
        post('/refresh')
        assert js("""return !!document.querySelector('[aria-label="第3个存档位无法读取"]')
            && !document.querySelector('[onclick="App.useSlot(2)"]');""")
        assert js(snapshot)[2] == '{broken'
        print('PASS: homepage refresh; bad-load isolation; good-load persistence; stale or unreadable slot preservation')
    finally:
        with suppress(OSError, RuntimeError):
            request(session, 'DELETE')


if __name__ == '__main__':
    main()
