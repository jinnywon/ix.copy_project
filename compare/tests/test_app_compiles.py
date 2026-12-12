"""app.py 는 테스트에서 실행하지 않으므로(Streamlit) 최소한 문법은 여기서 잡는다.
2026-09-22 문자열 안에 실제 줄바꿈이 들어간 채 배포돼 화면 전체가 'Script execution error' 로 죽은 적이 있다."""
import ast
import pathlib


def test_app_py_parses():
    src = pathlib.Path(__file__).resolve().parents[1] / "app.py"
    ast.parse(src.read_text(encoding="utf8"))
