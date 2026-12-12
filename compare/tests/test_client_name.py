from margin_engine.engine import short_client


def test_short_client_ignores_care_of():
    # 피드백 #6: Xero 고객명의 'c/-' 뒤(관리회사)는 무시하고 서브 주소와 비교
    assert short_client("*BP Horsley Park c/- For Goodluck Pty Ltd") == "*BP Horsley Park"
    assert short_client("*BP West Cabramatta C/- St Marys Company Pty Ltd") == "*BP West Cabramatta"
    assert short_client("SP 100 (1 Test St Alpha) c/- Alpha Strata") == "SP 100 (1 Test St Alpha)"
    assert short_client("SP 100 (1 Test St c/- Alpha) Alpha Strata") == "SP 100 (1 Test St c/- Alpha)"   # 괄호 안은 그대로
    assert short_client("- SP 200 (2 Long Rd Beta) Beta Strata") == "SP 200 (2 Long Rd Beta)"
