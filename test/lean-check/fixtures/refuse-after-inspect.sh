# Change the spec and make statechart's final Lake setup check refuse it.
echo 'theorem unapproved : True := trivial' >> N/S.lean
echo 'name = "nested"' > N/lakefile.toml
