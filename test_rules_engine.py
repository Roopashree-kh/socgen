from __future__ import annotations

import unittest

from rules_engine import ATTACK_SCENARIOS, RulesEngine


class RulesEngineTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = RulesEngine()

    def test_all_five_attack_patterns_produce_complete_incidents(self) -> None:
        for scenario_type in (
            "miner",
            "backdoor",
            "data_exfil",
            "credential_abuse",
            "burst",
        ):
            with self.subTest(scenario=scenario_type):
                incident = self.engine.analyze(scenario_type)
                self.assertEqual(incident["verdict"], "EPHEMERAL_THREAT")
                self.assertGreaterEqual(incident["risk_score"], 7)
                self.assertLessEqual(incident["risk_score"], 10)
                self.assertTrue(incident["risk_analysis"]["reasons"])
                self.assertTrue(incident["remediation"]["immediate"])
                self.assertTrue(incident["evidence"]["created_at"])
                self.assertTrue(incident["evidence"]["detected_at"])
                self.assertLess(incident["evidence"]["latency_seconds"], 60)
                self.assertIn("visual_signature", incident)
                self.assertIn("narrative", incident)

    def test_scenarios_declare_lifespan_and_identity_context(self) -> None:
        for scenario_type, scenario in ATTACK_SCENARIOS.items():
            with self.subTest(scenario=scenario_type):
                self.assertIn("lifespan_minutes", scenario)
                self.assertIn("namespace", scenario)
                self.assertIn("service_account", scenario)
                self.assertIn("creator_identity", scenario)

    def test_legitimate_short_lived_deploy_is_not_false_positive(self) -> None:
        incident = self.engine.analyze("legit")
        self.assertEqual(incident["verdict"], "PERSISTENT_NORMAL")
        self.assertEqual(
            incident["risk_analysis"]["classification"],
            "NORMAL_SHORT_LIVED_CICD",
        )
        self.assertEqual(incident["severity"], "LOW")
        self.assertFalse(
            incident["remediation"]["automated_response_enabled"]
        )

    def test_ephemeral_threshold_is_configurable(self) -> None:
        engine = RulesEngine(ephemeral_threshold_minutes=2)
        incident = engine.analyze("credential_abuse")
        self.assertFalse(incident["risk_analysis"]["is_ephemeral"])
        self.assertEqual(
            incident["risk_analysis"]["threshold_minutes"], 2
        )

    def test_context_correlation_is_present(self) -> None:
        incident = self.engine.analyze("backdoor")
        correlation = incident["risk_analysis"]["correlation"]
        self.assertEqual(correlation["namespace"], "kube-system")
        self.assertEqual(correlation["identity"], "system:anonymous")
        self.assertEqual(correlation["score"], 10)

    def test_ai_enhancements_are_integrated(self) -> None:
        incident = self.engine.analyze("data_exfil")
        self.assertIn("score", incident["anomaly_detection"])
        self.assertIn("projected_incidents", incident["prediction"])
        self.assertIn("estimated_cost_usd", incident["prediction"])
        self.assertGreater(len(incident["narrative"]), 80)


if __name__ == "__main__":
    unittest.main()
